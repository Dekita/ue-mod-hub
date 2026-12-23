/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/net/electron-fetch.ts
*
* A fetch for downloads on Chromium's network stack (Electron's net.request), so they go through
* the same proxy as everything else (the system's, or the one set in App Options). Unlike
* net.fetch it supports `redirect: 'manual'`: a redirect comes back as its own response (status
* and location, no body), so the downloader can check every hop before following it.
*
*/
import { net } from 'electron';
import type { IncomingMessage } from 'electron';
import { Readable } from 'node:stream';
import type { FetchLike } from './http';

const abortReason = (signal: AbortSignal): unknown => signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');

function headersOf(raw: Record<string, string | string[]>): Headers {
    const headers = new Headers();
    for (const [name, value] of Object.entries(raw)) {
        for (const item of Array.isArray(value) ? value : [value]) headers.append(name, item);
    }
    return headers;
}

/** Statuses a Response may not carry a body with. */
const NULL_BODY = new Set([101, 204, 205, 304]);

export const electronFetch: FetchLike = (input, init = {}) =>
    new Promise<Response>((resolve, reject) => {
        const signal = init.signal ?? undefined;
        if (signal?.aborted) return reject(abortReason(signal));
        const manual = init.redirect === 'manual';
        const request = net.request({ url: input, method: init.method ?? 'GET', redirect: manual ? 'manual' : 'follow', credentials: 'omit', cache: 'no-store' });
        new Headers(init.headers).forEach((value, name) => request.setHeader(name, value));

        let message: IncomingMessage | null = null;
        let settled = false;
        const onAbort = (): void => {
            const reason = abortReason(signal as AbortSignal);
            request.abort();
            // A body that is being read ends with the same error the request would have.
            (message as unknown as Readable | null)?.destroy(reason instanceof Error ? reason : new Error(String(reason)));
            if (!settled) {
                settled = true;
                reject(reason);
            }
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        const done = (): void => signal?.removeEventListener('abort', onAbort);

        request.on('redirect', (status, _method, redirectUrl, responseHeaders) => {
            if (!manual) return request.followRedirect();
            settled = true;
            done();
            const headers = headersOf(responseHeaders);
            if (!headers.has('location')) headers.set('location', redirectUrl);
            request.abort();
            resolve(new Response(null, { status, headers }));
        });
        request.on('response', (response) => {
            message = response;
            settled = true;
            const status = response.statusCode;
            const body = NULL_BODY.has(status) ? null : (Readable.toWeb(response as unknown as Readable) as ReadableStream<Uint8Array>);
            let ended = false;
            response.on('end', () => {
                ended = true;
                done();
            });
            response.on('error', done);
            // A body given up before its end (the reader cancelled it, or failed: too large, disk full)
            // closes this stream but not the request under it, which would go on downloading unread.
            (response as unknown as Readable).on('close', () => {
                done();
                if (!ended) request.abort();
            });
            resolve(new Response(body, { status, statusText: response.statusMessage, headers: headersOf(response.headers) }));
        });
        request.on('error', (error) => {
            done();
            if (settled) return;
            settled = true;
            // Same shape as Node's fetch ("fetch failed" with the network error as its cause), which toNetworkError reads.
            reject(Object.assign(new TypeError('fetch failed'), { cause: { code: error.message.replace(/^net::/, '') } }));
        });
        request.end();
    });
