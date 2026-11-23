import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildZip } from '../archive/testing/zip-writer';
import type { ZipEntrySpec } from '../archive/testing/zip-writer';
import { createFullModsService } from './service';
import type { FullModsService } from './service';
import { GAME_ID, createFakeEnv, nexusFile, placeFile } from './testing/fake-core';
import type { FakeEnv } from './testing/fake-core';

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

const listJson = (mods: { modId: number; fileId: number }[]): string => JSON.stringify({ format: 'ue-mod-hub.modlist', version: 1, gameKey: 'palworld', mods });

describe('export', () => {
    it('exports enabled Nexus mods as a ModListFile', async () => {
        addNexusFile(1, 11, [{ name: 'one.pak', data: '1' }]);
        await installNexus(1, 11);
        const { json } = await mods.exportList(GAME_ID);
        expect(JSON.parse(json)).toEqual({
            format: 'ue-mod-hub.modlist',
            version: 1,
            gameKey: 'palworld',
            mods: [{ modId: 1, fileId: 11, name: 'Nexus Mod 1', version: '11.0' }],
        });
    });
});

describe('planning', () => {
    it('classifies install / update / keep / remove', async () => {
        addNexusFile(1, 11, [{ name: 'one.pak', data: '1' }]);
        addNexusFile(1, 12, [{ name: 'one.pak', data: '1b' }]);
        addNexusFile(2, 21, [{ name: 'two.pak', data: '2' }]);
        addNexusFile(3, 31, [{ name: 'three.pak', data: '3' }]);
        addNexusFile(4, 41, [{ name: 'four.pak', data: '4' }]);
        await installNexus(1, 11);
        await installNexus(2, 21);
        await installNexus(4, 41);
        const plan = await mods.planFromText(GAME_ID, listJson([{ modId: 1, fileId: 12 }, { modId: 2, fileId: 21 }, { modId: 3, fileId: 31 }]), 'List');
        expect(plan.items.map((i) => [i.modId, i.action, i.blocked])).toEqual([
            [1, 'update', null],
            [2, 'keep', null],
            [3, 'install', null],
            [4, 'remove', null],
        ]);
        expect(plan.canApply).toBe(true);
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
        expect(premium.items.map((i) => [i.modId, i.blocked])).toEqual([
            [1, null],
            [2, 'This file is no longer available on Nexus Mods'],
            [5, null],
        ]);
        expect(premium.canApply).toBe(false);

        env.nexusState = { hasKey: true, account: { userId: 1, name: 'u', isPremium: false, isSupporter: false, avatarUrl: null }, rateLimits: null };
        const free = await mods.planFromText(GAME_ID, legacyList, 'Legacy');
        expect(free.items.find((i) => i.modId === 1)?.blocked).toContain('Premium');
        expect(free.items.find((i) => i.modId === 5)?.blocked).toBeNull();

        env.nexusState = { hasKey: false, account: null, rateLimits: null };
        const noKey = await mods.planFromText(GAME_ID, legacyList, 'Legacy');
        expect(noKey.items.find((i) => i.modId === 1)?.blocked).toContain('API key');
    });

    it('refuses a list for another game and invalid text', async () => {
        await expect(mods.planFromText(GAME_ID, JSON.stringify({ format: 'ue-mod-hub.modlist', version: 1, gameKey: 'hogwarts', mods: [] }), 'x')).rejects.toMatchObject({
            code: 'INVALID_ARGS',
        });
        await expect(mods.planFromText(GAME_ID, 'not json', 'x')).rejects.toMatchObject({ code: 'INVALID_ARGS' });
        await expect(mods.planFromText(GAME_ID, '{"hello":1}', 'x')).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    });

    it('plans a server mod list', async () => {
        addNexusFile(7, 71, [{ name: 'seven.pak', data: '7' }]);
        env.serverEntries = { title: 'Cool server', gameKey: 'palworld', entries: [{ modId: 7, fileId: 71 }] };
        const plan = await mods.planFromServer(GAME_ID, 'server-1', false);
        expect(plan).toMatchObject({ title: 'Cool server', canApply: true, items: [{ modId: 7, action: 'install' }] });
    });
});

describe('applying', () => {
    it('downloads everything before changing anything: a failed download leaves the game untouched', async () => {
        addNexusFile(1, 11, [{ name: 'one.pak', data: '1' }]);
        addNexusFile(2, 21, [{ name: 'two.pak', data: '2' }]);
        addNexusFile(9, 91, [{ name: 'nine.pak', data: '9' }]);
        await installNexus(9, 91);
        const plan = await mods.planFromText(GAME_ID, listJson([{ modId: 1, fileId: 11 }, { modId: 2, fileId: 21 }]), 'List');
        env.failDownloads.add(2);
        const ref = await mods.applyPlan({ planId: plan.planId, removeUnlisted: true });
        await expect(env.waitJob(ref.jobId)).rejects.toMatchObject({ code: 'NETWORK' });
        expect(existsSync(game('Pal/Content/Paks/~mods/one.pak'))).toBe(false);
        expect(readFileSync(game('Pal/Content/Paks/~mods/nine.pak'), 'utf8')).toBe('9');
        expect((await mods.list(GAME_ID)).map((m) => m.key)).toEqual(['nexus:9']);
    });

    it('installs, updates and removes unlisted mods only when asked', async () => {
        addNexusFile(1, 11, [{ name: 'one.pak', data: '1' }]);
        addNexusFile(1, 12, [{ name: 'one_v2.pak', data: '1b' }]);
        addNexusFile(2, 21, [{ name: 'two.pak', data: '2' }]);
        addNexusFile(9, 91, [{ name: 'nine.pak', data: '9' }]);
        await installNexus(1, 11);
        await installNexus(9, 91);

        const keepPlan = await mods.planFromText(GAME_ID, listJson([{ modId: 1, fileId: 12 }, { modId: 2, fileId: 21 }]), 'List');
        await env.waitJob((await mods.applyPlan({ planId: keepPlan.planId, removeUnlisted: false })).jobId);
        expect((await mods.list(GAME_ID)).map((m) => [m.key, m.nexus?.fileId])).toEqual([
            ['nexus:1', 12],
            ['nexus:2', 21],
            ['nexus:9', 91],
        ]);
        expect(existsSync(game('Pal/Content/Paks/~mods/one.pak'))).toBe(false);

        const removePlan = await mods.planFromText(GAME_ID, listJson([{ modId: 1, fileId: 12 }, { modId: 2, fileId: 21 }]), 'List');
        await env.waitJob((await mods.applyPlan({ planId: removePlan.planId, removeUnlisted: true })).jobId);
        expect((await mods.list(GAME_ID)).map((m) => m.key)).toEqual(['nexus:1', 'nexus:2']);
        expect(existsSync(game('Pal/Content/Paks/~mods/nine.pak'))).toBe(false);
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
});
