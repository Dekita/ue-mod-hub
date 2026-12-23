import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildZip } from '../archive/testing/zip-writer';
import { toRequirement } from '../nexus/requirements';
import { evaluateRequirements } from './requirements';
import type { RequirementFacts } from './requirements';
import { createFullModsService } from './service';
import type { FullModsService } from './service';
import { GAME_ID, createFakeEnv, nexusFile } from './testing/fake-env';
import type { FakeEnv } from './testing/fake-env';

describe('toRequirement', () => {
    it('reads a Nexus mod from its link, and keeps others as hosted elsewhere', () => {
        expect(toRequirement({ modId: '0', modName: 'PalSchema', url: 'https://www.nexusmods.com/palworld/mods/1659', notes: 'Needed', externalRequirement: false })).toEqual({
            name: 'PalSchema',
            notes: 'Needed',
            url: 'https://www.nexusmods.com/palworld/mods/1659',
            nexus: { game: 'palworld', modId: 1659 },
        });
        expect(toRequirement({ modId: '0', modName: 'RE-UE4SS', url: 'https://github.com/UE4SS-RE/RE-UE4SS/releases', notes: 'Use latest v3', externalRequirement: true })).toMatchObject({ name: 'RE-UE4SS', nexus: null });
        // Unsafe links are dropped; an entry with neither name nor link is skipped.
        expect(toRequirement({ modName: 'X', url: 'javascript:alert(1)' })).toMatchObject({ name: 'X', url: null });
        expect(toRequirement({})).toBeNull();
    });

    it('places a same-game Nexus mod that has no link by its game id', () => {
        const raw = { modId: '1496', modName: 'CNS - Custom Nanosuit System', url: '', notes: 'Required for Version 2.0.', externalRequirement: false, gameId: '7804' };
        expect(toRequirement(raw, { domain: 'stellarblade', gameId: 7804 })).toEqual({
            name: 'CNS - Custom Nanosuit System',
            notes: 'Required for Version 2.0.',
            url: 'https://www.nexusmods.com/stellarblade/mods/1496',
            nexus: { game: 'stellarblade', modId: 1496 },
        });
        // Another game's mod without a link cannot be placed.
        expect(toRequirement(raw, { domain: 'palworld', gameId: 6063 })).toMatchObject({ nexus: null });
    });
});

describe('evaluateRequirements', () => {
    const facts: RequirementFacts = {
        slug: 'palworld',
        records: [
            { nexus: { modId: 1659, fileId: 1 }, enabled: true },
            { nexus: { modId: 77, fileId: 1 }, enabled: false },
        ],
        loaders: [
            { kind: 'ue4ss', installed: true, pages: [] },
            { kind: 'dna', installed: false, pages: [{ game: 'site', modId: 1204 }] },
        ],
    };
    const req = (name: string, nexus: { game: string; modId: number } | null = null) => ({ name, notes: '', url: null, nexus });

    it('knows mod loaders by name or page, and installed mods of the same game', () => {
        expect(
            evaluateRequirements([req('RE-UE4SS'), req('DNA Mod Loader', { game: 'site', modId: 1204 }), req('PalSchema', { game: 'palworld', modId: 1659 }), req('Switched off', { game: 'palworld', modId: 77 }), req('Elsewhere'), req('Other game', { game: 'skyrim', modId: 3 })], facts).map((r) => [r.name, r.kind, r.loader, r.installed]),
        ).toEqual([
            ['RE-UE4SS', 'loader', 'ue4ss', true],
            ['DNA Mod Loader', 'loader', 'dna', false],
            ['PalSchema', 'mod', null, true],
            ['Switched off', 'mod', null, false],
            ['Elsewhere', 'other', null, null],
            ['Other game', 'other', null, null],
        ]);
    });
});

describe('missing requirements of installed mods', () => {
    let env: FakeEnv;
    let mods: FullModsService;
    beforeEach(async () => {
        env = await createFakeEnv();
        mods = createFullModsService(env.core);
    });
    afterEach(async () => {
        await env.cleanup();
    });

    it('lists only what is missing, for every installed mod at once', async () => {
        for (const modId of [10, 20]) {
            env.nexusFiles.set(modId, [{ file: nexusFile(modId * 10, { fileName: `Mod${modId}.zip` }), archive: buildZip([{ name: `Mod${modId}_P.pak`, data: 'x' }]) }]);
            await env.waitJob((await mods.installNexus({ gameId: GAME_ID, modId, fileId: modId * 10 })).jobId);
        }
        env.nexusRequirements.set('palworld:10', [
            { name: 'Mod 20', notes: '', url: 'https://www.nexusmods.com/palworld/mods/20', nexus: { game: 'palworld', modId: 20 } },
            { name: 'Mod 30', notes: 'Get this first', url: 'https://www.nexusmods.com/palworld/mods/30', nexus: { game: 'palworld', modId: 30 } },
        ]);
        expect((await mods.missingRequirements(GAME_ID)).map((m) => [m.modKey, m.missing.map((r) => r.name)])).toEqual([['nexus:10', ['Mod 30']]]);
        expect((await mods.requirements(GAME_ID, 10)).map((r) => [r.name, r.installed])).toEqual([
            ['Mod 20', true],
            ['Mod 30', false],
        ]);
        // Switching mod 20 off makes it missing too.
        await mods.setEnabled(GAME_ID, 'nexus:20', false);
        expect((await mods.missingRequirements(GAME_ID))[0]?.missing.map((r) => r.name)).toEqual(['Mod 20', 'Mod 30']);
    });
});
