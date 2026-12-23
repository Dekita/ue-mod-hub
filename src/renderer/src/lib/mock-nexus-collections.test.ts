/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/lib/mock-nexus-collections.test.ts
*
* Tests that the mock API (dev:web) answers for collections on Nexus Mods the way the app does:
* browsing, one revision, its preview for a free account, the downloads that preview waits for,
* and a collection's nxm link.
*
*/
// @vitest-environment jsdom
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PreloadApi } from '@shared/contract';
import type { CollectionPlan, InstalledMod, NexusCollectionRevision, NexusCollectionsPage, NxmRequest, PlanDownloads, SavedCollection } from '@shared/types';
import { installMockApi } from './mock-api';

type Mock = { nxmCollection: () => void };
let api: PreloadApi;
const links: NxmRequest[] = [];
const downloads: PlanDownloads[] = [];
const opened: string[] = [];
const PALWORLD = 'palworld.steam.game';

beforeAll(() => {
    vi.useFakeTimers();
    vi.spyOn(window, 'open').mockImplementation((url) => (opened.push(String(url)), null));
    installMockApi();
    api = (window as unknown as { api: PreloadApi }).api;
    api.on('nxm.received', (request) => void links.push(request));
    api.on('mods.planDownloads', (state) => void downloads.push(state));
});
afterAll(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

async function invoke<T>(command: string, args: unknown, ms = 1500): Promise<T> {
    const call = (api.invoke as unknown as (command: string, args: unknown) => Promise<{ ok: boolean; value?: unknown; error?: { code: string } }>)(command, args);
    await vi.advanceTimersByTimeAsync(ms);
    const answer = await call;
    if (!answer.ok) throw new Error(answer.error?.code ?? 'failed');
    return answer.value as T;
}

describe('mock collections on Nexus Mods', () => {
    it('browses them sorted and searched, a page at a time', async () => {
        const page = await invoke<NexusCollectionsPage>('nexus.collections', { gameId: PALWORLD, sort: 'endorsements' });
        expect(page.total).toBe(7);
        expect(page.nextOffset).toBeNull();
        expect(page.collections.map((c) => c.endorsements)).toEqual([...page.collections.map((c) => c.endorsements)].sort((a, b) => b - a));
        expect(page.collections.filter((c) => c.adult).map((c) => c.name)).toEqual(['After Dark']);
        const found = await invoke<NexusCollectionsPage>('nexus.collections', { gameId: PALWORLD, sort: 'downloads', query: 'cozy' });
        expect(found.collections.map((c) => c.name)).toEqual(['Cozy Base Builders']);
    });

    it('gives a revision with its mods, and none for one that does not exist', async () => {
        const revision = await invoke<NexusCollectionRevision>('nexus.collection', { gameSlug: 'palworld', slug: 'mock1', revision: null });
        expect(revision.collection.name).toBe('Starter Pack');
        expect(revision.mods.length).toBe(revision.collection.modCount);
        expect(revision.external).toHaveLength(1);
        await expect(invoke('nexus.collection', { gameSlug: 'palworld', slug: 'mock1', revision: 99 })).rejects.toThrow('NOT_FOUND');
        await expect(invoke('nexus.collection', { gameSlug: 'palworld', slug: 'nope', revision: null })).rejects.toThrow('NOT_FOUND');
    });

    it('previews one for a free account as downloads to make, takes them one press at a time and applies', async () => {
        const plan = await invoke<CollectionPlan>('mods.planCollection', { gameId: PALWORLD, source: { kind: 'nexus', slug: 'mock2', revision: null } });
        expect(plan.nexus).toMatchObject({ slug: 'mock2', gameSlug: 'palworld' });
        const work = plan.items.filter((i) => i.action === 'install' || i.action === 'update');
        expect(work.length).toBeGreaterThan(1);
        expect(work.every((i) => i.manual && i.blocked !== null)).toBe(true);
        expect(plan.canApply).toBe(false);

        const watch = await invoke<PlanDownloads>('mods.watchPlan', { planId: plan.planId });
        expect(watch.files.map((f) => f.state)).toEqual(work.map(() => 'waiting'));
        for (const file of watch.files) {
            await invoke('app.openExternal', { url: `https://www.nexusmods.com/palworld/mods/${file.modId}?tab=files&file_id=${file.fileId}&nmm=1` }, 5000);
        }
        // The pages were "opened" by the mock itself, and every file came back.
        expect(opened).toEqual([]);
        expect(downloads.at(-1)?.files.every((f) => f.state === 'ready')).toBe(true);
        // No prompt was shown for any of them.
        expect(links).toEqual([]);

        await invoke('mods.applyPlan', { planId: plan.planId, removeUnlisted: false }, 12_000);
        const installed = await invoke<InstalledMod[]>('mods.list', { gameId: PALWORLD });
        for (const item of work) expect(installed.some((m) => m.key === item.modKey)).toBe(true);
        const kept = (await invoke<SavedCollection[]>('mods.collections', { gameId: PALWORLD })).find((c) => c.nexus?.slug === 'mock2');
        expect(kept?.info.version).toMatch(/^revision \d+$/);
    });

    it('opens any other link in the browser', async () => {
        await invoke('app.openExternal', { url: 'https://www.nexusmods.com/palworld/mods/1313?tab=files&file_id=13133&nmm=1' });
        expect(opened).toEqual(['https://www.nexusmods.com/palworld/mods/1313?tab=files&file_id=13133&nmm=1']);
    });

    it('receives a collection link with no file and no key', async () => {
        (window as unknown as { umhMock: Mock }).umhMock.nxmCollection();
        expect(links.at(-1)).toMatchObject({ gameSlug: 'palworld', gameId: PALWORLD, modId: 0, fileId: 0, collection: { slug: 'mock1', revision: null } });
        const pending = await invoke<NxmRequest[]>('nxm.pending', undefined);
        expect(pending.some((r) => r.collection?.slug === 'mock1')).toBe(true);
    });
});
