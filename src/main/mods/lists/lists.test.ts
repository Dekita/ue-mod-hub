/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/lists/lists.test.ts
* 
* Tests for planning and applying collections read from a file or pasted text: the collection file
* and the older mod lists, with mod loaders, on/off states and what happens to unlisted mods.
* 
*/
import { existsSync, readFileSync } from 'node:fs';
import type { ModloaderStatus } from '@shared/types';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildZip } from '../../archive/testing/zip-writer';
import type { ZipEntrySpec } from '../../archive/testing/zip-writer';
import { createFullModsService } from '../service';
import type { FullModsService } from '../service';
import { GAME_ID, createFakeEnv, nexusFile, placeFile } from '../testing/fake-env';
import type { FakeEnv } from '../testing/fake-env';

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

function addNexusFile(modId: number, fileId: number, entries: ZipEntrySpec[]): void {
    const list = env.nexusFiles.get(modId) ?? [];
    list.push({ file: nexusFile(fileId, { fileName: `Mod${modId}-${fileId}.zip`, name: `Mod ${modId}`, version: `${fileId}.0` }), archive: buildZip(entries) });
    env.nexusFiles.set(modId, list);
}

async function installNexus(modId: number, fileId: number): Promise<void> {
    await env.waitJob((await mods.installNexus({ gameId: GAME_ID, modId, fileId })).jobId);
}

async function installLocal(name: string): Promise<void> {
    const archivePath = join(env.dir, 'downloads', `${name}.zip`);
    await placeFile(archivePath, buildZip([{ name: `${name}.pak`, data: name }]));
    await env.waitJob((await mods.installLocal({ gameId: GAME_ID, archivePath })).jobId);
}

const listJson = (mods: { modId: number; fileId: number }[]): string => JSON.stringify({ format: 'ue-mod-hub.modlist', version: 1, gameKey: 'palworld', mods });

const collectionJson = (mods: { modId: number; fileId: number; enabled?: boolean }[], over: Record<string, unknown> = {}): string =>
    JSON.stringify({
        format: 'ue-mod-hub.collection',
        version: 1,
        gameKey: 'palworld',
        info: { name: 'Co-op Night', description: 'For Friday.', author: 'Dekita', version: '1.2' },
        mods: mods.map((mod) => ({ enabled: true, ...mod })),
        ...over,
    });

const loader = (over: Partial<ModloaderStatus> = {}): ModloaderStatus => ({
    kind: 'ue4ss',
    state: 'notInstalled',
    required: true,
    installedVersion: null,
    installedFrom: null,
    external: false,
    needsNexusLink: false,
    nexusUrl: null,
    ...over,
});

const state = async (): Promise<[string, boolean][]> => (await mods.list(GAME_ID)).map((m) => [m.key, m.enabled]);

describe('planning', () => {
    it('classifies install / update / keep / unlisted', async () => {
        addNexusFile(1, 11, [{ name: 'one.pak', data: '1' }]);
        addNexusFile(1, 12, [{ name: 'one.pak', data: '1b' }]);
        addNexusFile(2, 21, [{ name: 'two.pak', data: '2' }]);
        addNexusFile(3, 31, [{ name: 'three.pak', data: '3' }]);
        addNexusFile(4, 41, [{ name: 'four.pak', data: '4' }]);
        await installNexus(1, 11);
        await installNexus(2, 21);
        await installNexus(4, 41);
        const plan = await mods.planFromText(GAME_ID, listJson([{ modId: 1, fileId: 12 }, { modId: 2, fileId: 21 }, { modId: 3, fileId: 31 }]), 'List');
        expect(plan.items.map((i) => [i.nexus?.modId, i.action, i.switch, i.blocked])).toEqual([
            [1, 'update', null, null],
            [2, 'keep', null, null],
            [3, 'install', null, null],
            [4, 'unlisted', 'off', null],
        ]);
        expect(plan.canApply).toBe(true);
        // A bare list: named after where it came from, nothing about itself, no loader.
        expect(plan).toMatchObject({ title: 'List', info: null, loaders: [] });
    });

    it('carries what the collection says about itself, and how each mod is switched', async () => {
        addNexusFile(1, 11, [{ name: 'one.pak', data: '1' }]);
        addNexusFile(2, 21, [{ name: 'two.pak', data: '2' }]);
        addNexusFile(3, 31, [{ name: 'three.pak', data: '3' }]);
        await installNexus(1, 11);
        await installNexus(2, 21);
        await mods.setEnabled(GAME_ID, 'nexus:2', false);
        const plan = await mods.planFromText(GAME_ID, collectionJson([{ modId: 1, fileId: 11, enabled: false }, { modId: 2, fileId: 21 }, { modId: 3, fileId: 31, enabled: false }]), 'file');
        expect(plan.title).toBe('Co-op Night');
        expect(plan.info).toEqual({ name: 'Co-op Night', description: 'For Friday.', author: 'Dekita', version: '1.2' });
        expect(plan.items.map((i) => [i.modKey, i.action, i.enabled, i.switch])).toEqual([
            ['nexus:1', 'keep', false, 'off'],
            ['nexus:2', 'keep', true, 'on'],
            ['nexus:3', 'install', false, 'off'],
        ]);
    });

    it('says what happens to each mod loader the collection expects', async () => {
        const plan = async (loaders: unknown[]) => (await mods.planFromText(GAME_ID, collectionJson([], { loaders }), 'file')).loaders;
        const ue4ss = { kind: 'ue4ss', version: 'v3.0.1' };

        // The game's config does not offer the loader at all.
        expect(await plan([ue4ss])).toEqual([{ kind: 'ue4ss', version: 'v3.0.1', installedVersion: null, state: 'unsupported' }]);

        env.modloaders.push(loader());
        expect(await plan([ue4ss])).toEqual([{ kind: 'ue4ss', version: 'v3.0.1', installedVersion: null, state: 'install' }]);
        Object.assign(env.modloaders[0]!, { needsNexusLink: true });
        expect((await plan([ue4ss]))[0]?.state).toBe('needsLink');

        Object.assign(env.modloaders[0]!, { needsNexusLink: false, state: 'installed', installedVersion: '3.0.1' });
        expect((await plan([ue4ss]))[0]).toMatchObject({ state: 'same', installedVersion: '3.0.1' });
        Object.assign(env.modloaders[0]!, { installedVersion: 'v3.0.0' });
        expect((await plan([ue4ss]))[0]).toMatchObject({ state: 'different', installedVersion: 'v3.0.0' });
        // A version that is not known on either side cannot be said to differ.
        expect((await plan([{ kind: 'ue4ss', version: null }]))[0]?.state).toBe('same');
        Object.assign(env.modloaders[0]!, { installedVersion: null, external: true });
        expect((await plan([ue4ss]))[0]?.state).toBe('same');
        // Found installed by hand, but not a loader the game's config lists: nothing the app can install.
        Object.assign(env.modloaders[0]!, { state: 'notInstalled', unlisted: true });
        expect((await plan([ue4ss]))[0]?.state).toBe('unsupported');
    });

    it('blocks items that cannot be obtained', async () => {
        addNexusFile(1, 11, [{ name: 'one.pak', data: '1' }]);
        await placeFile(join(env.cacheDir, 'Cached-5-51.zip'), buildZip([{ name: 'five.pak', data: '5' }]));
        const legacyList = JSON.stringify([
            { name: 'One', mod_id: 1, author: 'a', version: '1', file_id: 11, file_name: 'Mod1-11.zip' },
            { name: 'Gone', mod_id: 1, author: 'a', version: '1', file_id: 11, file_name: 'dup.zip' },
            { name: 'Missing', mod_id: 2, author: 'a', version: '1', file_id: 22, file_name: 'Mod2-22.zip' },
            { name: 'Cached', mod_id: 5, author: 'a', version: '1', file_id: 51, file_name: 'Cached-5-51.zip' },
        ]);

        const premium = await mods.planFromText(GAME_ID, legacyList, 'Legacy');
        expect(premium.items.map((i) => [i.nexus?.modId, i.blocked])).toEqual([
            [1, null],
            [2, 'This file is no longer available on Nexus Mods'],
            [5, null],
        ]);
        expect(premium.canApply).toBe(false);

        env.nexusState = { hasKey: true, account: { userId: 1, name: 'u', isPremium: false, isSupporter: false, avatarUrl: null }, rateLimits: null };
        const free = await mods.planFromText(GAME_ID, legacyList, 'Legacy');
        expect(free.items.find((i) => i.nexus?.modId === 1)?.blocked).toContain('Premium');
        expect(free.items.find((i) => i.nexus?.modId === 5)?.blocked).toBeNull();

        env.nexusState = { hasKey: false, account: null, rateLimits: null };
        const noKey = await mods.planFromText(GAME_ID, legacyList, 'Legacy');
        expect(noKey.items.find((i) => i.nexus?.modId === 1)?.blocked).toContain('API key');
    });

    it('refuses a collection for another game and invalid text', async () => {
        await expect(mods.planFromText(GAME_ID, JSON.stringify({ format: 'ue-mod-hub.modlist', version: 1, gameKey: 'hogwarts', mods: [] }), 'x')).rejects.toMatchObject({
            code: 'INVALID_ARGS',
        });
        await expect(mods.planFromText(GAME_ID, collectionJson([], { gameKey: 'hogwarts' }), 'x')).rejects.toMatchObject({ code: 'INVALID_ARGS' });
        await expect(mods.planFromText(GAME_ID, 'not json', 'x')).rejects.toMatchObject({ code: 'INVALID_ARGS' });
        await expect(mods.planFromText(GAME_ID, '{"hello":1}', 'x')).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    });

    it('plans a plain list of Nexus files for other callers: no name, every mod switched on', async () => {
        addNexusFile(1, 11, [{ name: 'one.pak', data: '1' }]);
        const plan = await mods.planFromEntries({ gameId: GAME_ID, title: 'From elsewhere', entries: [{ modId: 1, fileId: 11, name: 'One' }] });
        expect(plan).toMatchObject({ title: 'From elsewhere', info: null, items: [{ modKey: 'nexus:1', name: 'One', action: 'install', enabled: true, blocked: null }] });
    });
});

describe('applying', () => {
    it('downloads everything before changing anything: a failed download leaves the game untouched', async () => {
        addNexusFile(1, 11, [{ name: 'one.pak', data: '1' }]);
        addNexusFile(2, 21, [{ name: 'two.pak', data: '2' }]);
        addNexusFile(9, 91, [{ name: 'nine.pak', data: '9' }]);
        await installNexus(9, 91);
        env.modloaders.push(loader());
        const plan = await mods.planFromText(GAME_ID, collectionJson([{ modId: 1, fileId: 11 }, { modId: 2, fileId: 21 }], { loaders: [{ kind: 'ue4ss', version: 'v3' }] }), 'List');
        env.failDownloads.add(2);
        const ref = await mods.applyPlan({ planId: plan.planId, removeUnlisted: true });
        await expect(env.waitJob(ref.jobId)).rejects.toMatchObject({ code: 'NETWORK' });
        expect(existsSync(game('Pal/Content/Paks/~mods/one.pak'))).toBe(false);
        expect(readFileSync(game('Pal/Content/Paks/~mods/nine.pak'), 'utf8')).toBe('9');
        expect(await state()).toEqual([['nexus:9', true]]);
        // Not the loader either: it is installed once every download is there.
        expect(env.loaderInstalls).toEqual([]);
    });

    it('installs and updates, switches unlisted mods off, and removes them only when asked', async () => {
        addNexusFile(1, 11, [{ name: 'one.pak', data: '1' }]);
        addNexusFile(1, 12, [{ name: 'one_v2.pak', data: '1b' }]);
        addNexusFile(2, 21, [{ name: 'two.pak', data: '2' }]);
        addNexusFile(9, 91, [{ name: 'nine.pak', data: '9' }]);
        await installNexus(1, 11);
        await installNexus(9, 91);

        const keepPlan = await mods.planFromText(GAME_ID, listJson([{ modId: 1, fileId: 12 }, { modId: 2, fileId: 21 }]), 'List');
        await env.waitJob((await mods.applyPlan({ planId: keepPlan.planId, removeUnlisted: false })).jobId);
        expect((await mods.list(GAME_ID)).map((m) => [m.key, m.nexus?.fileId, m.enabled])).toEqual([
            ['nexus:1', 12, true],
            ['nexus:2', 21, true],
            // Not in the list: still installed, switched off.
            ['nexus:9', 91, false],
        ]);
        expect(existsSync(game('Pal/Content/Paks/~mods/one.pak'))).toBe(false);
        expect(existsSync(game('Pal/Content/Paks/~mods/nine.pak'))).toBe(false);

        const removePlan = await mods.planFromText(GAME_ID, listJson([{ modId: 1, fileId: 12 }, { modId: 2, fileId: 21 }]), 'List');
        expect(removePlan.items.map((i) => [i.modKey, i.action, i.switch])).toContainEqual(['nexus:9', 'unlisted', null]);
        await env.waitJob((await mods.applyPlan({ planId: removePlan.planId, removeUnlisted: true })).jobId);
        expect(await state()).toEqual([
            ['nexus:1', true],
            ['nexus:2', true],
        ]);
    });

    it('never removes a mod without a Nexus page: it is switched off', async () => {
        addNexusFile(1, 11, [{ name: 'one.pak', data: '1' }]);
        await installLocal('mine');
        const plan = await mods.planFromText(GAME_ID, collectionJson([{ modId: 1, fileId: 11 }]), 'file');
        expect(plan.items.map((i) => [i.modKey, i.action, i.switch])).toEqual([
            ['nexus:1', 'install', null],
            ['local:mine', 'unlisted', 'off'],
        ]);
        await env.waitJob((await mods.applyPlan({ planId: plan.planId, removeUnlisted: true })).jobId);
        expect(await state()).toEqual([
            ['local:mine', false],
            ['nexus:1', true],
        ]);
    });

    it('sets every listed mod on or off as the collection says, installing the ones it lists as off', async () => {
        addNexusFile(1, 11, [{ name: 'one.pak', data: '1' }]);
        addNexusFile(2, 21, [{ name: 'two.pak', data: '2' }]);
        addNexusFile(3, 31, [{ name: 'three.pak', data: '3' }]);
        await installNexus(1, 11);
        await installNexus(2, 21);
        await mods.setEnabled(GAME_ID, 'nexus:2', false);
        const plan = await mods.planFromText(GAME_ID, collectionJson([{ modId: 1, fileId: 11, enabled: false }, { modId: 2, fileId: 21 }, { modId: 3, fileId: 31, enabled: false }]), 'file');
        await env.waitJob((await mods.applyPlan({ planId: plan.planId, removeUnlisted: false })).jobId);
        expect(await state()).toEqual([
            ['nexus:1', false],
            ['nexus:2', true],
            ['nexus:3', false],
        ]);
        expect(existsSync(game('Pal/Content/Paks/~mods/one.pak'))).toBe(false);
        expect(readFileSync(game('Pal/Content/Paks/~mods/two.pak'), 'utf8')).toBe('2');
        expect(existsSync(game('Pal/Content/Paks/~mods/three.pak'))).toBe(false);
        // Switched back on later, the mod that was installed off is all there.
        await mods.setEnabled(GAME_ID, 'nexus:3', true);
        expect(readFileSync(game('Pal/Content/Paks/~mods/three.pak'), 'utf8')).toBe('3');
    });

    it('installs a missing mod loader first, as a step of the same job, and leaves an installed one alone', async () => {
        addNexusFile(1, 11, [{ name: 'one.pak', data: '1' }]);
        env.modloaders.push(loader(), loader({ kind: 'dna', state: 'installed', installedVersion: '1.0' }));
        const loaders = [
            { kind: 'ue4ss', version: 'v3.0.1' },
            { kind: 'dna', version: '2.0' },
        ];
        const plan = await mods.planFromText(GAME_ID, collectionJson([{ modId: 1, fileId: 11 }], { loaders }), 'file');
        expect(plan.loaders.map((l) => [l.kind, l.state])).toEqual([
            ['ue4ss', 'install'],
            ['dna', 'different'],
        ]);
        const before = env.core.jobs.list().length;
        await env.waitJob((await mods.applyPlan({ planId: plan.planId, removeUnlisted: false })).jobId);
        expect(env.loaderInstalls).toEqual(['ue4ss']);
        expect(await state()).toEqual([['nexus:1', true]]);
        // One job for the whole collection.
        expect(env.core.jobs.list().length - before).toBe(1);
        expect(env.modloaders.find((s) => s.kind === 'dna')?.installedVersion).toBe('1.0');
    });

    it('changes no mod when the mod loader cannot be installed', async () => {
        addNexusFile(1, 11, [{ name: 'one.pak', data: '1' }]);
        addNexusFile(9, 91, [{ name: 'nine.pak', data: '9' }]);
        await installNexus(9, 91);
        env.modloaders.push(loader());
        env.failLoaderInstall = true;
        const plan = await mods.planFromText(GAME_ID, collectionJson([{ modId: 1, fileId: 11 }], { loaders: [{ kind: 'ue4ss', version: null }] }), 'file');
        await expect(env.waitJob((await mods.applyPlan({ planId: plan.planId, removeUnlisted: true })).jobId)).rejects.toMatchObject({ code: 'NETWORK' });
        expect(await state()).toEqual([['nexus:9', true]]);
    });

    it('does not install a loader that needs a Nexus link, or one the game does not offer: the mods are still applied', async () => {
        addNexusFile(1, 11, [{ name: 'one.pak', data: '1' }]);
        env.modloaders.push(loader({ needsNexusLink: true }));
        const loaders = [
            { kind: 'ue4ss', version: null },
            { kind: 'dna', version: null },
        ];
        const plan = await mods.planFromText(GAME_ID, collectionJson([{ modId: 1, fileId: 11 }], { loaders }), 'file');
        await env.waitJob((await mods.applyPlan({ planId: plan.planId, removeUnlisted: false })).jobId);
        expect(env.loaderInstalls).toEqual([]);
        expect(await state()).toEqual([['nexus:1', true]]);
    });

    it('stops where it is when cancelled, with every mod either as it was or fully installed', async () => {
        addNexusFile(1, 11, [{ name: 'one.pak', data: '1' }]);
        addNexusFile(9, 91, [{ name: 'nine.pak', data: '9' }]);
        await installNexus(9, 91);
        env.modloaders.push(loader());
        const plan = await mods.planFromText(GAME_ID, collectionJson([{ modId: 1, fileId: 11 }], { loaders: [{ kind: 'ue4ss', version: null }] }), 'file');
        // Cancelled while the loader installs: the mods have not been touched yet.
        const installWithin = env.core.modloader.installWithin;
        env.core.modloader.installWithin = async (gameId, kind, job) => {
            env.core.jobs.cancel(job.jobId);
            return installWithin(gameId, kind, job);
        };
        await expect(env.waitJob((await mods.applyPlan({ planId: plan.planId, removeUnlisted: true })).jobId)).rejects.toMatchObject({ code: 'CANCELLED' });
        expect(await state()).toEqual([['nexus:9', true]]);
    });

    it('refuses blocked plans unless skipBlocked, and plans are single use', async () => {
        addNexusFile(1, 11, [{ name: 'one.pak', data: '1' }]);
        const plan = await mods.planFromText(GAME_ID, listJson([{ modId: 1, fileId: 11 }, { modId: 2, fileId: 22 }]), 'List');
        expect(plan.canApply).toBe(false);
        await expect(mods.applyPlan({ planId: plan.planId, removeUnlisted: false })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
        await env.waitJob((await mods.applyPlan({ planId: plan.planId, removeUnlisted: false, skipBlocked: true })).jobId);
        expect((await mods.list(GAME_ID)).map((m) => m.key)).toEqual(['nexus:1']);
        await expect(mods.applyPlan({ planId: plan.planId, removeUnlisted: false })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('keeps an applied collection among the game’s collections, without replacing one of the same name', async () => {
        addNexusFile(1, 11, [{ name: 'one.pak', data: '1' }]);
        addNexusFile(2, 21, [{ name: 'two.pak', data: '2' }]);
        const apply = async (json: string, label = 'friends') => env.waitJob((await mods.applyPlan({ planId: (await mods.planFromText(GAME_ID, json, label)).planId, removeUnlisted: false })).jobId);
        const names = async () => (await mods.collections.list(GAME_ID)).map((c) => c.info.name);

        // Only looked at: nothing is kept.
        await mods.planFromText(GAME_ID, collectionJson([{ modId: 1, fileId: 11 }]), 'file');
        expect(await names()).toEqual([]);

        await apply(collectionJson([{ modId: 1, fileId: 11 }]));
        expect(await mods.collections.list(GAME_ID)).toMatchObject([{ info: { name: 'Co-op Night', author: 'Dekita' }, modCount: 1, active: true }]);
        // The same collection again is the one that is there; another under its name gets a name of its own.
        await apply(collectionJson([{ modId: 1, fileId: 11 }]));
        expect(await names()).toEqual(['Co-op Night']);
        await apply(collectionJson([{ modId: 2, fileId: 21 }]));
        expect(await names()).toEqual(['Co-op Night', 'Co-op Night (2)']);
        // A bare list is called after where it came from.
        await apply(listJson([{ modId: 1, fileId: 11 }]));
        expect(await names()).toEqual(['Co-op Night', 'Co-op Night (2)', 'friends']);
    });
});
