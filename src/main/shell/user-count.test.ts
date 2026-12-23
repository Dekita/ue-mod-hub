/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/shell/user-count.test.ts
* 
* Tests for the anonymous active-user counter ping.
* 
*/
import { describe, expect, it, vi } from 'vitest';
import type { FetchLike } from './user-count';
import { USER_COUNT_FAILURE_TTL_MS, USER_COUNT_TTL_MS, USER_COUNT_URL, createUserCounter } from './user-count';

function reply(body: unknown, ok = true): ReturnType<FetchLike> {
    return Promise.resolve({ ok, json: () => Promise.resolve(body) });
}

describe('createUserCounter', () => {
    it('posts only uuid + version and returns the counter', async () => {
        const fetch = vi.fn<FetchLike>(() => reply({ success: true, counter: 1234 }));
        const count = createUserCounter({ fetch, uuid: () => 'u-1', version: '1.2.3', now: () => 0 });
        expect(await count()).toBe(1234);
        expect(fetch).toHaveBeenCalledTimes(1);
        const [url, init] = fetch.mock.calls[0] as Parameters<FetchLike>;
        expect(url).toBe(USER_COUNT_URL);
        expect(init.method).toBe('POST');
        expect(JSON.parse(init.body)).toEqual({ uuid: 'u-1', version: '1.2.3' });
    });

    it('caches for 10 minutes and shares an in-flight request', async () => {
        let time = 0;
        const fetch = vi.fn<FetchLike>(() => reply({ success: true, counter: 5 }));
        const count = createUserCounter({ fetch, uuid: () => 'u', version: '1', now: () => time });
        await Promise.all([count(), count(), count()]);
        expect(fetch).toHaveBeenCalledTimes(1);
        time = USER_COUNT_TTL_MS - 1;
        await count();
        expect(fetch).toHaveBeenCalledTimes(1);
        time = USER_COUNT_TTL_MS + 1;
        await count();
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('returns null on any failure and never throws', async () => {
        const cases: FetchLike[] = [
            () => Promise.reject(new Error('offline')),
            () => reply({ success: true }, false),
            () => reply({ success: false, counter: 9 }),
            () => reply('nonsense'),
            () => reply({ success: true, counter: 'many' }),
            () => Promise.resolve({ ok: true, json: () => Promise.reject(new SyntaxError('bad json')) }),
        ];
        for (const fetch of cases) {
            const count = createUserCounter({ fetch, uuid: () => 'u', version: '1', now: () => 0 });
            await expect(count()).resolves.toBeNull();
        }
        // success with no counter mirrors the legacy `counter || 0`
        const zero = createUserCounter({ fetch: () => reply({ success: true }), uuid: () => 'u', version: '1' });
        expect(await zero()).toBe(0);
    });

    it('retries a failure sooner than a success', async () => {
        let time = 0;
        const fetch = vi.fn<FetchLike>(() => Promise.reject(new Error('offline')));
        const count = createUserCounter({ fetch, uuid: () => 'u', version: '1', now: () => time });
        await count();
        await count();
        expect(fetch).toHaveBeenCalledTimes(1);
        time = USER_COUNT_FAILURE_TTL_MS + 1;
        await count();
        expect(fetch).toHaveBeenCalledTimes(2);
    });
});
