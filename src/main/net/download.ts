import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { AppError } from '@shared/errors';
import type { DownloadProgress, DownloadService, Logger } from '../core';
import { nullLogger } from '../base/logger';
import { contentLength, displayUrl, getFollowingRedirects, toNetworkError } from './http';
import type { FetchLike } from './http';

export interface DownloaderOptions {
    logger?: Logger;
    userAgent?: string;
    /** Test hook: permit plain http (local test servers). Never set in the app. */
    allowHttp?: boolean;
    maxRedirects?: number;
    fetch?: FetchLike;
}

const DEFAULT_TEXT_MAX_BYTES = 4 * 1024 * 1024;
const DEFAULT_TEXT_TIMEOUT_MS = 15_000;

function isFsError(error: unknown): error is NodeJS.ErrnoException {
    return error instanceof Error && typeof (error as NodeJS.ErrnoException).syscall === 'string';
}

/** Content-length only describes our byte count when the body was not transparently decoded. */
function expectedBytes(response: Response): number | null {
    const encoding = response.headers.get('content-encoding');
    if (encoding && encoding.toLowerCase() !== 'identity') return null;
    return contentLength(response);
}

export function createDownloader(options: DownloaderOptions = {}): DownloadService {
    const logger = options.logger ?? nullLogger;
    const allowHttp = options.allowHttp === true;
    const maxRedirects = options.maxRedirects ?? 5;
    const fetchImpl: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
    const baseHeaders: Record<string, string> = options.userAgent ? { 'user-agent': options.userAgent } : {};

    async function toFile(
        url: string,
        destPath: string,
        opts: { signal?: AbortSignal; onProgress?: (progress: DownloadProgress) => void; maxBytes?: number } = {},
    ): Promise<{ sizeBytes: number }> {
        const { signal, onProgress, maxBytes } = opts;
        const partPath = `${destPath}.part`;
        const label = displayUrl(url);
        try {
            signal?.throwIfAborted();
            await mkdir(dirname(destPath), { recursive: true });
            const response = await getFollowingRedirects(url, {
                signal,
                headers: { ...baseHeaders, 'accept-encoding': 'identity' },
                allowHttp,
                maxRedirects,
                fetch: fetchImpl,
            });
            if (response.status !== 200) {
                await response.body?.cancel().catch(() => undefined);
                throw new AppError('NETWORK', `Download failed (HTTP ${response.status}): ${label}`);
            }
            const total = expectedBytes(response);
            if (maxBytes !== undefined && total !== null && total > maxBytes) {
                await response.body?.cancel().catch(() => undefined);
                throw new AppError('NETWORK', `Download is larger than the allowed ${maxBytes} bytes: ${label}`);
            }
            if (!response.body) throw new AppError('NETWORK', `Download returned no data: ${label}`);

            let received = 0;
            const counter = new Transform({
                transform(chunk: Buffer, _encoding, callback) {
                    received += chunk.length;
                    if (maxBytes !== undefined && received > maxBytes) {
                        callback(new AppError('NETWORK', `Download is larger than the allowed ${maxBytes} bytes: ${label}`));
                        return;
                    }
                    onProgress?.({ receivedBytes: received, totalBytes: total });
                    callback(null, chunk);
                },
            });
            const body = Readable.fromWeb(response.body as WebReadableStream<Uint8Array>);
            await pipeline(body, counter, createWriteStream(partPath), signal ? { signal } : {});
            if (total !== null && received !== total) {
                throw new AppError('NETWORK', `Download incomplete (${received} of ${total} bytes): ${label}`);
            }
            signal?.throwIfAborted();
            await rename(partPath, destPath);
            logger.debug(`downloaded ${received} bytes from ${label}`);
            return { sizeBytes: received };
        } catch (error) {
            await rm(partPath, { force: true }).catch(() => undefined);
            if (!signal?.aborted && !(error instanceof AppError) && isFsError(error)) {
                throw new AppError('IO', `Could not save the download (${error.code ?? error.syscall})`, { cause: error });
            }
            const mapped = toNetworkError(error, url, signal, 'Download');
            logger.warn(`download failed: ${mapped.message}`);
            throw mapped;
        }
    }

    async function text(
        url: string,
        opts: { signal?: AbortSignal; headers?: Record<string, string>; maxBytes?: number; timeoutMs?: number } = {},
    ): Promise<string> {
        const maxBytes = opts.maxBytes ?? DEFAULT_TEXT_MAX_BYTES;
        const timeout = AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TEXT_TIMEOUT_MS);
        const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
        const label = displayUrl(url);
        try {
            const response = await getFollowingRedirects(url, {
                signal,
                headers: { ...baseHeaders, ...opts.headers },
                allowHttp,
                maxRedirects,
                fetch: fetchImpl,
            });
            if (!response.ok) {
                await response.body?.cancel().catch(() => undefined);
                throw new AppError('NETWORK', `Request failed (HTTP ${response.status}): ${label}`);
            }
            const declared = contentLength(response);
            if (declared !== null && declared > maxBytes) {
                await response.body?.cancel().catch(() => undefined);
                throw new AppError('NETWORK', `Response too large: ${label}`);
            }
            if (!response.body) return '';
            const chunks: Uint8Array[] = [];
            let size = 0;
            const reader = response.body.getReader();
            for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                size += value.byteLength;
                if (size > maxBytes) {
                    await reader.cancel().catch(() => undefined);
                    throw new AppError('NETWORK', `Response too large: ${label}`);
                }
                chunks.push(value);
            }
            return Buffer.concat(chunks).toString('utf8');
        } catch (error) {
            throw toNetworkError(error, url, opts.signal, 'Request');
        }
    }

    return { toFile, text };
}
