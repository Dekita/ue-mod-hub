/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/data/EventBridge.test.tsx
* 
* Tests for the event bridge that turns main process events into query invalidations and job updates.
* 
*/
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import type { Job, NexusState } from '@shared/types';
import { act, cleanup, render } from '@/test/render';
import { EventBridge } from './EventBridge';
import { createQueryClient } from './query-client';
import { queryKeys } from './keys';

const listeners = new Map<string, (payload: unknown) => void>();
const emit = (event: string, payload: unknown) => act(() => listeners.get(event)?.(payload));

const job = (id: string, state: Job['state'] = 'running'): Job =>
    ({ id, kind: 'install', title: id, gameId: null, state, progress: null, detail: '', cancellable: true, createdAt: '', log: [], error: null }) as unknown as Job;

let client: QueryClient;
beforeEach(() => {
    listeners.clear();
    (window as unknown as { api: unknown }).api = {
        invoke: async () => ({ ok: true, value: null }),
        on: (event: string, listener: (payload: unknown) => void) => {
            listeners.set(event, listener);
            return () => listeners.delete(event);
        },
        pathForFile: () => '',
    };
    client = createQueryClient();
    render(
        <QueryClientProvider client={client}>
            <EventBridge />
        </QueryClientProvider>,
    );
});
afterEach(() => cleanup());

describe('EventBridge', () => {
    it('reloads the jobs list instead of showing one job when nothing is loaded yet', () => {
        const spy = vi.spyOn(client, 'invalidateQueries');
        emit('jobs.updated', job('a'));
        expect(client.getQueryData(queryKeys.command('jobs.list'))).toBeUndefined();
        expect(spy).toHaveBeenCalledWith({ queryKey: queryKeys.command('jobs.list') });
    });

    it('merges a job into a loaded list', () => {
        client.setQueryData(queryKeys.command('jobs.list'), [job('a')]);
        emit('jobs.updated', job('b'));
        expect((client.getQueryData<Job[]>(queryKeys.command('jobs.list')) ?? []).map((j) => j.id)).toEqual(['a', 'b']);
    });

    it('reloads Nexus data only when the key or account changes', () => {
        const spy = vi.spyOn(client, 'invalidateQueries');
        const state = (userId: number | null, remaining = 1): NexusState =>
            ({ hasKey: userId !== null, account: userId === null ? null : { userId }, rateLimits: { dailyRemaining: remaining } }) as unknown as NexusState;
        client.setQueryData(queryKeys.command('nexus.state'), state(1));
        emit('nexus.changed', state(1, 2));
        expect(spy).not.toHaveBeenCalled();
        emit('nexus.changed', state(2));
        expect(spy.mock.calls.map(([filters]) => (filters as { queryKey: unknown[] }).queryKey[1])).toEqual(['nexus.tracked', 'nexus.mod', 'nexus.files', 'nexus.browse', 'nexus.media']);
    });

    it('reloads the mod list but only marks update checks and verify results stale on mods.changed', () => {
        const spy = vi.spyOn(client, 'invalidateQueries');
        emit('mods.changed', { gameId: 'g' });
        const calls = spy.mock.calls.map(([filters]) => filters as { queryKey: unknown[]; refetchType?: string });
        const find = (command: string) => calls.find((f) => f.queryKey[1] === command);
        expect(find('mods.list')?.refetchType).toBeUndefined();
        expect(find('mods.checkUpdates')).toEqual({ queryKey: queryKeys.command('mods.checkUpdates', { gameId: 'g' }), refetchType: 'none' });
        expect(find('mods.verify')).toEqual({ queryKey: queryKeys.all('mods.verify'), refetchType: 'none' });
    });

    it('re-checks the verify report when a repair finishes', () => {
        const spy = vi.spyOn(client, 'invalidateQueries');
        emit('jobs.updated', { ...job('r'), kind: 'repair' });
        emit('jobs.updated', { ...job('r', 'done'), kind: 'repair' });
        expect(spy.mock.calls.map(([filters]) => filters)).toContainEqual({ queryKey: queryKeys.all('mods.verify') });
    });

    it('re-checks once for a batch of repairs, when the last of them is over', () => {
        const spy = vi.spyOn(client, 'invalidateQueries');
        const verifies = () => spy.mock.calls.filter(([filters]) => (filters as { queryKey: unknown[]; refetchType?: string }).queryKey[1] === 'mods.verify').length;
        const repair = (id: string, state: Job['state'] = 'running', gameId = 'g') => ({ ...job(id, state), kind: 'repair', gameId });
        client.setQueryData(queryKeys.command('jobs.list'), [repair('a'), repair('b'), repair('c'), repair('other', 'running', 'h')]);
        emit('jobs.updated', repair('a', 'done'));
        emit('jobs.updated', repair('b', 'done'));
        expect(verifies()).toBe(0);
        // The last one failed: the ones before it still changed files.
        emit('jobs.updated', repair('c', 'failed'));
        expect(verifies()).toBe(1);
        // Another game's repair is its own batch.
        emit('jobs.updated', repair('other', 'done', 'h'));
        expect(verifies()).toBe(2);
        // Nothing was repaired: nothing to check again.
        emit('jobs.updated', repair('d'));
        emit('jobs.updated', repair('d', 'cancelled'));
        expect(verifies()).toBe(2);
    });

    it('reloads requirement status when mods or mod loaders change', () => {
        const spy = vi.spyOn(client, 'invalidateQueries');
        emit('mods.changed', { gameId: 'g' });
        const afterMods = spy.mock.calls.map(([filters]) => filters);
        expect(afterMods).toContainEqual({ queryKey: queryKeys.all('mods.requirements') });
        expect(afterMods).toContainEqual({ queryKey: queryKeys.command('mods.missingRequirements', { gameId: 'g' }) });
        spy.mockClear();
        emit('games.changed', []);
        const afterGames = spy.mock.calls.map(([filters]) => filters);
        expect(afterGames).toContainEqual({ queryKey: queryKeys.all('mods.requirements') });
        expect(afterGames).toContainEqual({ queryKey: queryKeys.all('mods.missingRequirements') });
    });
});
