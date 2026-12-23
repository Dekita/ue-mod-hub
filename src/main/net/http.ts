/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/net/http.ts
* 
* Holds HTTP helpers that redact URLs for display and follow redirects hop by hop with request
* options.
* 
*/
import { AppError } from '@shared/errors';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface RequestOptions {
    signal?: AbortSignal;
    headers?: Record<string, string>;
    /** Plain http is refused unless this is set (tests only). */
    allowHttp: boolean;
    maxRedirects: number;
    fetch: FetchLike;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/** URL without query string or fragment: CDN and nxm URLs carry tokens there. */
export function displayUrl(url: string | URL): string {
    try {
        const parsed = typeof url === 'string' ? new URL(url) : url;
        return `${parsed.origin}${parsed.pathname}`;
    } catch {
        return '(invalid url)';
    }
}

function checkedUrl(raw: string | URL, allowHttp: boolean): URL {
    let url: URL;
    try {
        url = typeof raw === 'string' ? new URL(raw) : raw;
    } catch {
        throw new AppError('NETWORK', 'Invalid download URL');
    }
    const ok = url.protocol === 'https:' || (allowHttp && url.protocol === 'http:');
    if (!ok) throw new AppError('NETWORK', `Refusing non-https URL: ${displayUrl(url)}`);
    if (url.username || url.password) throw new AppError('NETWORK', 'URLs with credentials are not allowed');
    return url;
}

/**
 * GET that follows redirects by hand so every hop is checked against the https-only rule.
 * Custom headers are only sent to the origin of the first URL.
 */
export async function getFollowingRedirects(url: string, options: RequestOptions): Promise<Response> {
    let current = checkedUrl(url, options.allowHttp);
    const origin = current.origin;
    for (let hop = 0; ; hop++) {
        const headers = current.origin === origin ? options.headers : undefined;
        const response = await options.fetch(current.toString(), { method: 'GET', redirect: 'manual', signal: options.signal, headers });
        if (!REDIRECT_STATUSES.has(response.status)) return response;
        await response.body?.cancel().catch(() => undefined);
        const location = response.headers.get('location');
        if (!location) throw new AppError('NETWORK', `Redirect without location from ${displayUrl(current)}`);
        if (hop >= options.maxRedirects) throw new AppError('NETWORK', `Too many redirects from ${displayUrl(url)}`);
        let next: URL;
        try {
            next = new URL(location, current);
        } catch {
            throw new AppError('NETWORK', `Invalid redirect from ${displayUrl(current)}`);
        }
        current = checkedUrl(next, options.allowHttp);
    }
}

/** Parses a content-length header; null when absent or malformed. */
export function contentLength(response: Response): number | null {
    const raw = response.headers.get('content-length');
    if (raw === null || !/^\d{1,15}$/.test(raw.trim())) return null;
    return Number(raw.trim());
}

/** Maps any failure of a request to an AppError whose message never contains a query string. */
export function toNetworkError(error: unknown, url: string, userSignal: AbortSignal | undefined, what: string): AppError {
    if (userSignal?.aborted) return new AppError('CANCELLED', `${what} cancelled`);
    if (error instanceof AppError) return error;
    if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
        return new AppError('NETWORK', `${what} timed out: ${displayUrl(url)}`, { cause: error });
    }
    const cause = error instanceof Error ? (error.cause as { code?: unknown } | undefined) : undefined;
    const code = typeof cause?.code === 'string' ? ` (${cause.code})` : '';
    return new AppError('NETWORK', `${what} failed: ${displayUrl(url)}${code}`, { cause: error });
}
