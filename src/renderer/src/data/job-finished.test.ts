/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/data/job-finished.test.ts
*
* Tests for waiting on a job through the cached job list: no polling, and it always ends.
*
*/
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QueryClient } from '@tanstack/react-query';
import type { Job } from '@shared/types';
import { jobFinished } from './job-finished';
import { STALE_TIMES, UPDATE_CHECK_STALE_MS, queryKeys } from './keys';
import { commandQueryOptions } from './hooks';
import { createQueryClient } from './query-client';

const job = (id: string, finishedAt: string | null = null) => ({ id, finishedAt, state: finishedAt ? 'done' : 'running' }) as unknown as Job;
const key = queryKeys.command('jobs.list');

let client: QueryClient;
let invoke: ReturnType<typeof vi.fn>;
let listed: Job[];
beforeEach(() => {
    listed = [job('a')];
    invoke = vi.fn(async () => ({ ok: true, value: listed }));
    (window as unknown as { api: unknown }).api = { invoke, on: () => () => undefined, pathForFile: () => '' };
    client = createQueryClient();
});
afterEach(() => {
    client.clear();
    vi.useRealTimers();
});

const settled = async (promise: Promise<void>) => {
    let done = false;
    void promise.then(() => (done = true));
    for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
    return done;
};

describe('jobFinished', () => {
    it('resolves when the cached list shows the job finished, asking main for the list once at most', async () => {
        const waiting = jobFinished(client, 'a');
        expect(await settled(waiting)).toBe(false);
        // What the event bridge does on jobs.updated.
        client.setQueryData(key, [job('a', '2025-01-01T00:00:00Z')]);
        expect(await settled(waiting)).toBe(true);
        expect(invoke).toHaveBeenCalledTimes(1);
    });

    it('resolves when the job is gone from the list', async () => {
        const waiting = jobFinished(client, 'a');
        expect(await settled(waiting)).toBe(false);
        client.setQueryData(key, []);
        expect(await settled(waiting)).toBe(true);

        // Never listed at all: known once the list has loaded.
        listed = [];
        expect(await settled(jobFinished(client, 'missing'))).toBe(true);
    });

    it('gives up after the timeout instead of waiting for ever', async () => {
        vi.useFakeTimers();
        let done = false;
        void jobFinished(client, 'a', 1000).then(() => (done = true));
        await vi.advanceTimersByTimeAsync(999);
        expect(done).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(done).toBe(true);
    });
});

describe('update check stale time', () => {
    it('is one value, the command\'s own', () => {
        expect(STALE_TIMES['mods.checkUpdates']).toBe(UPDATE_CHECK_STALE_MS);
        expect(commandQueryOptions('mods.checkUpdates', { gameId: 'g' }).staleTime).toBe(UPDATE_CHECK_STALE_MS);
    });
});
