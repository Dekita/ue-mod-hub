/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/net/download.ts
* 
* Downloads files and text over https, following redirects by hand with stall timeouts and progress
* reporting.
* 
*/
import { randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { AppError } from '@shared/errors';
import type { DownloadProgress, DownloadService, Logger } from '../core';
import { isRetryableFsError } from '../base/atomic-write';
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
    /** A download that receives nothing for this long (headers or body) fails. Default 60 s. */
    stallTimeoutMs?: number;
}

const DEFAULT_TEXT_MAX_BYTES = 4 * 1024 * 1024;
const DEFAULT_TEXT_TIMEOUT_MS = 15_000;
const DEFAULT_STALL_TIMEOUT_MS = 60_000;

/** An abort signal that fires when `touch()` has not been called for `ms`. */
function stallWatch(ms: number): { signal: AbortSignal; touch: () => void; stop: () => void; stalled: () => boolean } {
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const touch = (): void => {
        clearTimeout(timer);
        timer = setTimeout(() => controller.abort(new Error('stalled')), ms);
        timer.unref?.();
    };
    touch();
    return { signal: controller.signal, touch, stop: () => clearTimeout(timer), stalled: () => controller.signal.aborted };
}

function isFsError(error: unknown): error is NodeJS.ErrnoException {
    return error instanceof Error && typeof (error as NodeJS.ErrnoException).syscall === 'string';
}

/** Content-length only describes our byte count when the body was not transparently decoded. */
function expectedBytes(response: Response): number | null {
    const encoding = response.headers.get('content-encoding');
    if (encoding && encoding.toLowerCase() !== 'identity') return null;
    return contentLength(response);
}

/** The part files of the downloads running in this process, by resolved path. */
const activeParts = new Set<string>();

/** `<dest>.<12 hex>.part`: the name `toFile` gives a download in progress. */
const PART_FILE = /\.[0-9a-f]{12}\.part$/;
const STALE_PART_AGE_MS = 60 * 60 * 1000;
const RENAME_RETRIES = 5;

/**
 * Moves the finished part file into place. Windows can briefly lock a file that was just written
 * (antivirus, indexer; or another download that put its copy at the same destination a moment
 * ago), so the rename is tried again a few times before it counts as failed.
 */
async function moveIntoPlace(partPath: string, destPath: string): Promise<void> {
    for (let attempt = 0; ; attempt++) {
        try {
            await rename(partPath, destPath);
            return;
        } catch (error) {
            if (attempt >= RENAME_RETRIES || !isRetryableFsError(error)) throw error;
            await new Promise((done) => setTimeout(done, 50 * (attempt + 1)));
        }
    }
}

/**
 * Removes part files left behind in `dir` (and its subfolders, `depth` levels down) by downloads
 * that never got to clean up: the app was closed or crashed mid-download. A download removes its
 * own part file whenever it fails or is cancelled, so anything found here belongs to nobody. Left
 * alone: the part files of downloads running in this process, and files changed within `minAgeMs`
 * (another copy of the app may be writing them). Returns the files removed; never throws.
 */
export async function sweepStaleParts(dir: string, options: { depth?: number; minAgeMs?: number; now?: number } = {}): Promise<string[]> {
    const minAgeMs = options.minAgeMs ?? STALE_PART_AGE_MS;
    const now = options.now ?? Date.now();
    const removed: string[] = [];
    const walk = async (folder: string, depth: number): Promise<void> => {
        const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
        for (const entry of entries) {
            const path = join(folder, entry.name);
            if (entry.isDirectory()) {
                if (depth > 0) await walk(path, depth - 1);
                continue;
            }
            if (!entry.isFile() || !PART_FILE.test(entry.name) || activeParts.has(resolve(path))) continue;
            try {
                if (now - (await stat(path)).mtimeMs < minAgeMs) continue;
                // Checked again: a download may have started on this very name since the folder was listed.
                if (activeParts.has(resolve(path))) continue;
                await rm(path);
                removed.push(path);
            } catch {
                // gone already, or held open by something: leave it for the next start
            }
        }
    };
    await walk(dir, options.depth ?? 3);
    return removed;
}

export function createDownloader(options: DownloaderOptions = {}): DownloadService {
    const logger = options.logger ?? nullLogger;
    const allowHttp = options.allowHttp === true;
    const maxRedirects = options.maxRedirects ?? 5;
    const fetchImpl: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
    const baseHeaders: Record<string, string> = options.userAgent ? { 'user-agent': options.userAgent } : {};
    const stallMs = options.stallTimeoutMs ?? DEFAULT_STALL_TIMEOUT_MS;

    async function toFile(
        url: string,
        destPath: string,
        opts: { signal?: AbortSignal; onProgress?: (progress: DownloadProgress) => void; maxBytes?: number } = {},
    ): Promise<{ sizeBytes: number }> {
        const { signal: userSignal, onProgress, maxBytes } = opts;
        // Its own name per download: two downloads to one destination never write into each other's file.
        const partPath = `${destPath}.${randomBytes(6).toString('hex')}.part`;
        const label = displayUrl(url);
        const stall = stallWatch(stallMs);
        const signal = userSignal ? AbortSignal.any([userSignal, stall.signal]) : stall.signal;
        // The request's own off switch: a download that ends for any reason (too large, disk full, a
        // status that is not 200) must not leave its request running, whatever the fetch underneath
        // does when its body is merely cancelled.
        const request = new AbortController();
        const activeKey = resolve(partPath);
        activeParts.add(activeKey);
        try {
            signal.throwIfAborted();
            await mkdir(dirname(destPath), { recursive: true });
            const response = await getFollowingRedirects(url, {
                signal: AbortSignal.any([signal, request.signal]),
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
                    stall.touch();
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
            stall.touch();
            await pipeline(body, counter, createWriteStream(partPath), { signal });
            if (total !== null && received !== total) {
                throw new AppError('NETWORK', `Download incomplete (${received} of ${total} bytes): ${label}`);
            }
            signal.throwIfAborted();
            await moveIntoPlace(partPath, destPath);
            logger.debug(`downloaded ${received} bytes from ${label}`);
            return { sizeBytes: received };
        } catch (error) {
            await rm(partPath, { force: true }).catch(() => undefined);
            if (!signal.aborted && !(error instanceof AppError) && isFsError(error)) {
                throw new AppError('IO', `Could not save the download (${error.code ?? error.syscall})`, { cause: error });
            }
            const mapped =
                stall.stalled() && !userSignal?.aborted
                    ? new AppError('NETWORK', `Download stalled (no data for ${Math.round(stallMs / 1000)} s): ${label}`, { cause: error })
                    : toNetworkError(error, url, userSignal, 'Download');
            logger.warn(`download failed: ${mapped.message}`);
            throw mapped;
        } finally {
            stall.stop();
            activeParts.delete(activeKey);
            // After a finished download this does nothing: the request has ended.
            request.abort();
        }
    }

    async function text(
        url: string,
        opts: { signal?: AbortSignal; headers?: Record<string, string>; maxBytes?: number; timeoutMs?: number } = {},
    ): Promise<string> {
        const maxBytes = opts.maxBytes ?? DEFAULT_TEXT_MAX_BYTES;
        const timeout = AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TEXT_TIMEOUT_MS);
        // Aborted when this ends, so a response given up (not ok, too large) does not go on arriving.
        const request = new AbortController();
        const signal = AbortSignal.any(opts.signal ? [opts.signal, timeout, request.signal] : [timeout, request.signal]);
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
        } finally {
            request.abort();
        }
    }

    return { toFile, text };
}
