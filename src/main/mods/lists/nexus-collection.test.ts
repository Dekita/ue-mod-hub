/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/lists/nexus-collection.test.ts
*
* Tests for a collection from Nexus Mods: read as the app's own kind of collection, planned and
* applied like any other, kept with where it came from, with its optional mods left out when asked.
* And for an account without Premium: the preview waits for the files the user downloads from the
* mod pages, takes their links without a prompt and applies once they are in.
*
*/
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NexusCollectionRevision, NxmRequest, PlanDownloads } from '@shared/types';
import { buildZip } from '../../archive/testing/zip-writer';
import { createFullModsService } from '../service';
import type { FullModsService } from '../service';
import { GAME_ID, createFakeEnv, nexusFile } from '../testing/fake-env';
import type { FakeEnv } from '../testing/fake-env';
import { collectionFromRevision } from './nexus-collection';

let env: FakeEnv;
let mods: FullModsService;

beforeEach(async () => {
    env = await createFakeEnv();
    mods = createFullModsService(env.core);
});
afterEach(async () => {
    await env.cleanup();
});

const game = (rel: string): string => join(env.gameRoot, ...rel.split('/'));

function addNexusFile(modId: number, fileId: number): void {
    const list = env.nexusFiles.get(modId) ?? [];
    list.push({ file: nexusFile(fileId, { fileName: `Mod${modId}-${fileId}.zip`, name: `Mod ${modId}`, version: `${fileId}.0` }), archive: buildZip([{ name: `mod${modId}.pak`, data: String(fileId) }]) });
    env.nexusFiles.set(modId, list);
}

const mod = (modId: number, fileId: number, optional = false) => ({ modId, fileId, name: `Mod ${modId}`, version: '1.0', sizeBytes: 1024, optional, adult: false });

function revision(over: Partial<NexusCollectionRevision> = {}, number = 3): NexusCollectionRevision {
    return {
        collection: {
            slug: 'abc123', gameSlug: 'palworld', name: 'Cozy Pack', summary: 'Everything cozy.\nNo combat.', author: 'Curator', category: null, endorsements: 1, downloads: 2,
            tileUrl: null, thumbnailUrl: null, revision: number, modCount: 3, sizeBytes: 3072, updatedAt: null, adult: false, url: `https://www.nexusmods.com/games/palworld/collections/abc123/revisions/${number}`,
        },
        revision: number,
        latestRevision: 5,
        mods: [mod(1, 11), mod(2, 21), mod(3, 31, true)],
        external: [{ name: 'RE-UE4SS', url: 'https://github.com/UE4SS-RE/RE-UE4SS', optional: false }],
        deletedFiles: 1,
        otherGames: ['Shared Lib'],
        ...over,
    };
}

function publish(found: NexusCollectionRevision): void {
    env.nexusCollections.set(`${found.collection.slug}:${found.revision}`, found);
    env.nexusCollections.set(`${found.collection.slug}:latest`, found);
}

const freeAccount = (): void => {
    env.nexusState = { hasKey: true, account: { userId: 1, name: 'u', isPremium: false, isSupporter: false, avatarUrl: null }, rateLimits: null };
};

const state = async (): Promise<[string, boolean][]> => (await mods.list(GAME_ID)).map((m) => [m.key, m.enabled]);

describe('a revision as a collection', () => {
    it('lists the mods in order, all switched on, and says where it is from', () => {
        const { collection, optional, nexus } = collectionFromRevision(revision(), 'palworld');
        expect(collection).toEqual({
            gameKey: 'palworld',
            info: { name: 'Cozy Pack', description: 'Everything cozy.\nNo combat.', author: 'Curator', version: 'revision 3' },
            loaders: [],
            mods: [
                { modId: 1, fileId: 11, name: 'Mod 1', version: '1.0', enabled: true },
                { modId: 2, fileId: 21, name: 'Mod 2', version: '1.0', enabled: true },
                { modId: 3, fileId: 31, name: 'Mod 3', version: '1.0', enabled: true },
            ],
            local: [],
            nexus: { gameSlug: 'palworld', slug: 'abc123', revision: 3 },
        });
        expect([...optional]).toEqual(['3:31']);
        expect(nexus).toEqual({
            gameSlug: 'palworld', slug: 'abc123', revision: 3, url: 'https://www.nexusmods.com/games/palworld/collections/abc123/revisions/3', adult: false, latestRevision: 5,
            external: [{ name: 'RE-UE4SS', url: 'https://github.com/UE4SS-RE/RE-UE4SS', optional: false }], deletedFiles: 1, otherGames: ['Shared Lib'],
        });
    });

    it('cleans what its author wrote before anything shows it', () => {
        const found = revision();
        found.collection.name = 'Cozy‮ Pack\u0007';
        found.collection.author = 'Cur‎ator';
        const { collection } = collectionFromRevision(found, 'palworld');
        expect(collection.info?.name).toBe('Cozy Pack');
        expect(collection.info?.author).not.toMatch(/[‎‮]/);
    });
});

describe('with Premium', () => {
    beforeEach(() => {
        for (const [modId, fileId] of [[1, 11], [2, 21], [3, 31], [2, 22]] as const) addNexusFile(modId, fileId);
        publish(revision());
    });

    it('plans it like any collection, with the optional mods marked and what is not carried over named', async () => {
        const plan = await mods.planFromNexus(GAME_ID, 'abc123', 3);
        expect(plan.title).toBe('Cozy Pack');
        expect(plan.info).toEqual({ name: 'Cozy Pack', description: 'Everything cozy.\nNo combat.', author: 'Curator', version: 'revision 3' });
        expect(plan.items.map((i) => [i.modKey, i.action, i.enabled, i.blocked, i.optional ?? false, i.manual ?? false])).toEqual([
            ['nexus:1', 'install', true, null, false, false],
            ['nexus:2', 'install', true, null, false, false],
            ['nexus:3', 'install', true, null, true, false],
        ]);
        expect(plan.canApply).toBe(true);
        expect(plan.nexus).toMatchObject({ slug: 'abc123', revision: 3, latestRevision: 5, deletedFiles: 1, otherGames: ['Shared Lib'], external: [{ name: 'RE-UE4SS' }] });
    });

    it('asks for the newest published revision when none is named, and fails plainly for one Nexus does not have', async () => {
        expect((await mods.planFromNexus(GAME_ID, 'abc123', null)).nexus?.revision).toBe(3);
        await expect(mods.planFromNexus(GAME_ID, 'abc123', 9)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('installs it and keeps it among the game’s collections with where it came from', async () => {
        const plan = await mods.planFromNexus(GAME_ID, 'abc123', 3);
        await env.waitJob((await mods.applyPlan({ planId: plan.planId, removeUnlisted: false })).jobId);
        expect(await state()).toEqual([['nexus:1', true], ['nexus:2', true], ['nexus:3', true]]);
        expect(existsSync(game('Pal/Content/Paks/~mods/mod3.pak'))).toBe(true);
        expect(await mods.collections.list(GAME_ID)).toEqual([
            expect.objectContaining({ info: { name: 'Cozy Pack', description: 'Everything cozy.\nNo combat.', author: 'Curator', version: 'revision 3' }, modCount: 3, active: true, nexus: { gameSlug: 'palworld', slug: 'abc123', revision: 3 } }),
        ]);
    });

    it('leaves the optional mods out when asked: not installed, and not part of what is kept', async () => {
        const plan = await mods.planFromNexus(GAME_ID, 'abc123', 3);
        await env.waitJob((await mods.applyPlan({ planId: plan.planId, removeUnlisted: false, skipOptional: true })).jobId);
        expect(await state()).toEqual([['nexus:1', true], ['nexus:2', true]]);
        expect(env.downloads).toEqual(['1-11', '2-21']);
        const [kept] = await mods.collections.list(GAME_ID);
        expect(kept).toMatchObject({ modCount: 2, active: true });
    });

    it('keeps an optional mod that is already installed as the collection lists it, even when the others are left out', async () => {
        await env.waitJob((await mods.installNexus({ gameId: GAME_ID, modId: 3, fileId: 31 })).jobId);
        const plan = await mods.planFromNexus(GAME_ID, 'abc123', 3);
        expect(plan.items.find((i) => i.modKey === 'nexus:3')).toMatchObject({ action: 'keep', optional: true });
        await env.waitJob((await mods.applyPlan({ planId: plan.planId, removeUnlisted: false, skipOptional: true })).jobId);
        expect(await state()).toEqual([['nexus:1', true], ['nexus:2', true], ['nexus:3', true]]);
        expect((await mods.collections.list(GAME_ID))[0]).toMatchObject({ modCount: 3 });
    });

    it('a newer revision takes the place of the one kept before, under the name it has', async () => {
        const first = await mods.planFromNexus(GAME_ID, 'abc123', 3);
        await env.waitJob((await mods.applyPlan({ planId: first.planId, removeUnlisted: false })).jobId);
        const newer = revision({ mods: [mod(1, 11), mod(2, 22)] }, 4);
        newer.collection.name = 'Cozy Pack Reloaded';
        publish(newer);
        const second = await mods.planFromNexus(GAME_ID, 'abc123', 4);
        expect(second.items.map((i) => [i.modKey, i.action])).toEqual([['nexus:1', 'keep'], ['nexus:2', 'update'], ['nexus:3', 'unlisted']]);
        await env.waitJob((await mods.applyPlan({ planId: second.planId, removeUnlisted: false })).jobId);
        const list = await mods.collections.list(GAME_ID);
        expect(list).toHaveLength(1);
        expect(list[0]).toMatchObject({ info: { name: 'Cozy Pack', version: 'revision 4' }, modCount: 2, nexus: { slug: 'abc123', revision: 4 } });
    });

    it('a collection from a file of the same name is still kept apart', async () => {
        const plan = await mods.planFromNexus(GAME_ID, 'abc123', 3);
        await env.waitJob((await mods.applyPlan({ planId: plan.planId, removeUnlisted: false })).jobId);
        const file = JSON.stringify({ format: 'ue-mod-hub.collection', version: 1, gameKey: 'palworld', info: { name: 'Cozy Pack' }, mods: [{ modId: 1, fileId: 11, enabled: true }] });
        const other = await mods.planFromText(GAME_ID, file, 'file');
        await env.waitJob((await mods.applyPlan({ planId: other.planId, removeUnlisted: false })).jobId);
        expect((await mods.collections.list(GAME_ID)).map((c) => [c.info.name, c.nexus?.revision ?? null])).toEqual([['Cozy Pack', 3], ['Cozy Pack (2)', null]]);
    });
});

describe('without Premium', () => {
    const link = (modId: number, fileId: number, over: Partial<NxmRequest> = {}): NxmRequest => {
        const token = `token-${modId}-${fileId}`;
        env.nxmTokens.set(token, { gameSlug: 'palworld', modId, fileId, key: 'k', expires: 9_999_999_999 });
        return { token, gameSlug: 'palworld', modId, fileId, gameId: GAME_ID, modloaderKind: null, receivedAt: '', ...over };
    };
    const announced = (): PlanDownloads[] => env.events.filter((e) => e.event === 'mods.planDownloads').map((e) => e.payload as PlanDownloads);
    /** Waits for the download jobs the links started. */
    const settle = async (): Promise<void> => {
        for (const job of env.core.jobs.list().filter((j) => j.kind === 'download')) await env.waitJob(job.id).catch(() => undefined);
    };
    const states = (downloads: PlanDownloads | undefined) => downloads?.files.map((f) => [f.modId, f.state]);

    beforeEach(() => {
        for (const [modId, fileId] of [[1, 11], [2, 21], [3, 31]] as const) addNexusFile(modId, fileId);
        publish(revision());
        freeAccount();
    });

    it('marks what the user has to download from the mod pages, and applies only the rest until then', async () => {
        const plan = await mods.planFromNexus(GAME_ID, 'abc123', 3);
        expect(plan.items.map((i) => [i.modKey, i.manual ?? false, i.blocked !== null])).toEqual([['nexus:1', true, true], ['nexus:2', true, true], ['nexus:3', true, true]]);
        expect(plan.canApply).toBe(false);
        await expect(mods.applyPlan({ planId: plan.planId, removeUnlisted: false })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    });

    it('takes the link of a file it waits for without a prompt, downloads it and counts it in', async () => {
        const plan = await mods.planFromNexus(GAME_ID, 'abc123', 3);
        expect(states(mods.watchPlan(plan.planId))).toEqual([[1, 'waiting'], [2, 'waiting'], [3, 'waiting']]);
        expect(env.receiveNxm(link(2, 21))).toBe(true);
        expect(states(announced().at(-1))).toEqual([[1, 'waiting'], [2, 'downloading'], [3, 'waiting']]);
        await settle();
        expect(states(announced().at(-1))).toEqual([[1, 'waiting'], [2, 'ready'], [3, 'waiting']]);
        // Downloaded with the link's key, nothing installed yet, and the link is used up.
        expect(env.downloads).toEqual(['2-21']);
        expect(await state()).toEqual([]);
        expect(env.nxmTokens.has('token-2-21')).toBe(false);
        // Asking again says where things stand.
        expect(states(mods.watchPlan(plan.planId))).toEqual([[1, 'waiting'], [2, 'ready'], [3, 'waiting']]);
    });

    it('applies once every file is in, and keeps the collection', async () => {
        const plan = await mods.planFromNexus(GAME_ID, 'abc123', 3);
        mods.watchPlan(plan.planId);
        for (const [modId, fileId] of [[1, 11], [2, 21], [3, 31]] as const) expect(env.receiveNxm(link(modId, fileId))).toBe(true);
        await settle();
        await env.waitJob((await mods.applyPlan({ planId: plan.planId, removeUnlisted: false })).jobId);
        expect(await state()).toEqual([['nexus:1', true], ['nexus:2', true], ['nexus:3', true]]);
        // Each file was downloaded once: applying took them from the cache.
        expect(env.downloads.sort()).toEqual(['1-11', '2-21', '3-31']);
        expect((await mods.collections.list(GAME_ID))[0]).toMatchObject({ active: true, nexus: { slug: 'abc123', revision: 3 } });
        // The plan is gone: a later link for one of its files is asked about as usual.
        expect(env.receiveNxm(link(1, 11))).toBe(false);
    });

    it('can be applied with what has arrived so far', async () => {
        const plan = await mods.planFromNexus(GAME_ID, 'abc123', 3);
        mods.watchPlan(plan.planId);
        env.receiveNxm(link(1, 11));
        await settle();
        await env.waitJob((await mods.applyPlan({ planId: plan.planId, removeUnlisted: false, skipBlocked: true })).jobId);
        expect(await state()).toEqual([['nexus:1', true]]);
    });

    it('needs only the required files when the optional ones are left out', async () => {
        const plan = await mods.planFromNexus(GAME_ID, 'abc123', 3);
        mods.watchPlan(plan.planId);
        env.receiveNxm(link(1, 11));
        env.receiveNxm(link(2, 21));
        await settle();
        await env.waitJob((await mods.applyPlan({ planId: plan.planId, removeUnlisted: false, skipOptional: true })).jobId);
        expect(await state()).toEqual([['nexus:1', true], ['nexus:2', true]]);
    });

    it('leaves every other link to its prompt: another file, a loader, a config, a collection, another game’s page', async () => {
        const plan = await mods.planFromNexus(GAME_ID, 'abc123', 3);
        // Not watched yet: nothing is taken.
        expect(env.receiveNxm(link(1, 11))).toBe(false);
        mods.watchPlan(plan.planId);
        expect(env.receiveNxm(link(1, 12))).toBe(false);
        expect(env.receiveNxm(link(9, 91))).toBe(false);
        expect(env.receiveNxm(link(1, 11, { modloaderKind: 'ue4ss' }))).toBe(false);
        expect(env.receiveNxm(link(1, 11, { gameConfig: true }))).toBe(false);
        expect(env.receiveNxm(link(1, 11, { gameSlug: 'skyrimspecialedition' }))).toBe(false);
        expect(env.receiveNxm({ ...link(1, 11), modId: 0, fileId: 0, collection: { slug: 'abc123', revision: 3 } })).toBe(false);
        expect(env.core.jobs.list().filter((j) => j.kind === 'download')).toEqual([]);
    });

    it('takes the file for the plan’s own game, whichever game with that Nexus page the link was matched to', async () => {
        const plan = await mods.planFromNexus(GAME_ID, 'abc123', 3);
        mods.watchPlan(plan.planId);
        expect(env.receiveNxm(link(1, 11, { gameId: 'palworld.steam.server' }))).toBe(true);
        await settle();
        expect(env.core.jobs.list().find((j) => j.kind === 'download')).toMatchObject({ gameId: GAME_ID, state: 'done' });
    });

    it('swallows a second click on the site while the first download runs, and asks as usual once the file is in', async () => {
        const plan = await mods.planFromNexus(GAME_ID, 'abc123', 3);
        mods.watchPlan(plan.planId);
        expect(env.receiveNxm(link(1, 11))).toBe(true);
        expect(env.receiveNxm(link(1, 11))).toBe(true);
        await settle();
        expect(env.core.jobs.list().filter((j) => j.kind === 'download')).toHaveLength(1);
        expect(env.receiveNxm(link(1, 11))).toBe(false);
    });

    it('waits for the file again when its download failed, and drops the link', async () => {
        const plan = await mods.planFromNexus(GAME_ID, 'abc123', 3);
        mods.watchPlan(plan.planId);
        env.failDownloads.add(1);
        env.receiveNxm(link(1, 11));
        await settle();
        expect(states(announced().at(-1))).toEqual([[1, 'waiting'], [2, 'waiting'], [3, 'waiting']]);
        expect(env.core.jobs.list().find((j) => j.kind === 'download')).toMatchObject({ state: 'failed' });
        expect(env.nxmTokens.has('token-1-11')).toBe(false);
        // Pressed again on the site: it is taken again.
        env.failDownloads.delete(1);
        expect(env.receiveNxm(link(1, 11))).toBe(true);
        await settle();
        expect(states(announced().at(-1))).toEqual([[1, 'ready'], [2, 'waiting'], [3, 'waiting']]);
    });

    it('stops taking links when the preview is closed, and finds what was downloaded when it is opened again', async () => {
        const plan = await mods.planFromNexus(GAME_ID, 'abc123', 3);
        mods.watchPlan(plan.planId);
        env.receiveNxm(link(1, 11));
        await settle();
        mods.unwatchPlan(plan.planId);
        expect(env.receiveNxm(link(2, 21))).toBe(false);
        // Closing twice, or a plan that is gone, is nothing.
        mods.unwatchPlan(plan.planId);
        mods.unwatchPlan('no-such-plan');
        expect(() => mods.watchPlan('no-such-plan')).toThrowError(expect.objectContaining({ code: 'NOT_FOUND' }));
        // The file is in the download cache: a new preview no longer waits for it.
        const again = await mods.planFromNexus(GAME_ID, 'abc123', 3);
        expect(again.items.map((i) => [i.modKey, i.blocked === null])).toEqual([['nexus:1', true], ['nexus:2', false], ['nexus:3', false]]);
        expect(states(mods.watchPlan(again.planId))).toEqual([[2, 'waiting'], [3, 'waiting']]);
    });

    it('waits for the one file of a collection file too', async () => {
        const file = JSON.stringify({ format: 'ue-mod-hub.collection', version: 1, gameKey: 'palworld', info: { name: 'From A Friend' }, mods: [{ modId: 1, fileId: 11, enabled: true }] });
        const plan = await mods.planFromText(GAME_ID, file, 'file');
        expect(plan.items[0]).toMatchObject({ manual: true });
        expect(states(mods.watchPlan(plan.planId))).toEqual([[1, 'waiting']]);
        expect(env.receiveNxm(link(1, 11))).toBe(true);
        await settle();
        await env.waitJob((await mods.applyPlan({ planId: plan.planId, removeUnlisted: false })).jobId);
        expect(await state()).toEqual([['nexus:1', true]]);
    });
});
