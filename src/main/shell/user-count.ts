/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/shell/user-count.ts
* 
* Sends an anonymous active-user counter ping with injected fetch, caching results and never throwing.
* 
* Anonymous active-user counter ping (dekitarpg.com). Electron-free; fetch is injected. Never throws.
* 
*/

import { USER_COUNT_URL } from '../base/endpoints';

export { USER_COUNT_URL };
export const USER_COUNT_TTL_MS = 10 * 60 * 1000;
/** Failures are cached briefly so a dead network is not hammered on every page view. */
export const USER_COUNT_FAILURE_TTL_MS = 60 * 1000;
const TIMEOUT_MS = 10_000;

export type FetchLike = (
    url: string,
    init: { method: 'POST'; headers: Record<string, string>; body: string; signal: AbortSignal },
) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

export interface UserCounterOptions {
    fetch: FetchLike;
    uuid: () => string;
    version: string;
    now?: () => number;
}

export function createUserCounter(options: UserCounterOptions): () => Promise<number | null> {
    const now = options.now ?? Date.now;
    let cached: { value: number | null; expires: number } | null = null;
    let inFlight: Promise<number | null> | null = null;

    const request = async (): Promise<number | null> => {
        try {
            const response = await options.fetch(USER_COUNT_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                // uuid + version only: nothing else about the user leaves the machine
                body: JSON.stringify({ uuid: options.uuid(), version: options.version }),
                signal: AbortSignal.timeout(TIMEOUT_MS),
            });
            if (!response.ok) return null;
            const data: unknown = await response.json();
            if (!data || typeof data !== 'object') return null;
            const { success, counter } = data as { success?: unknown; counter?: unknown };
            if (success !== true) return null;
            if (counter === undefined || counter === null) return 0;
            return typeof counter === 'number' && Number.isFinite(counter) && counter >= 0 ? Math.floor(counter) : null;
        } catch {
            return null;
        }
    };

    return async () => {
        if (cached && cached.expires > now()) return cached.value;
        inFlight ??= request().then((value) => {
            cached = { value, expires: now() + (value === null ? USER_COUNT_FAILURE_TTL_MS : USER_COUNT_TTL_MS) };
            inFlight = null;
            return value;
        });
        return inFlight;
    };
}
