/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/lists/saved.test.ts
*
* Tests for the collections saved in the app: saving the mods as they are, switching to one (at
* once when its mods are installed, through a preview when some are missing), exporting one to a
* file without the mods that have no Nexus page, and reading the profiles file they replace.
*
*/
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CollectionSwitchOutcome, CollectionSwitchResult } from '@shared/types';
import { buildZip } from '../../archive/testing/zip-writer';
import { createFullModsService } from '../service';
import type { FullModsService } from '../service';
import { GAME_ID, createFakeEnv, nexusFile, placeFile } from '../testing/fake-env';
import type { FakeEnv } from '../testing/fake-env';
import { parseCollection } from './collection';
import { COLLECTIONS_FILE, MAX_COLLECTIONS, profileToCollection } from './saved';

let env: FakeEnv;
let mods: FullModsService;
beforeEach(async () => {
    env = await createFakeEnv();
    mods = createFullModsService(env.core);
});
afterEach(async () => {
    await env.cleanup();
});

async function installLocal(name: string): Promise<void> {
    const archivePath = join(env.dir, 'downloads', `${name}.zip`);
    await placeFile(archivePath, buildZip([{ name: `${name}.pak`, data: name }]));
    await env.waitJob((await mods.installLocal({ gameId: GAME_ID, archivePath })).jobId);
}

function addNexusFile(modId: number, fileId: number): void {
    const list = env.nexusFiles.get(modId) ?? [];
    list.push({ file: nexusFile(fileId, { fileName: `Mod${modId}-${fileId}.zip`, name: `Mod ${modId}`, version: `${fileId}.0` }), archive: buildZip([{ name: `mod${modId}-${fileId}.pak`, data: `${fileId}` }]) });
    env.nexusFiles.set(modId, list);
}

async function installNexus(modId: number, fileId: number): Promise<void> {
    addNexusFile(modId, fileId);
    await env.waitJob((await mods.installNexus({ gameId: GAME_ID, modId, fileId })).jobId);
}

const state = async (): Promise<[string, boolean][]> => (await mods.list(GAME_ID)).map((m) => [m.key, m.enabled]);
const enabledKeys = async (): Promise<string[]> => (await mods.list(GAME_ID)).filter((m) => m.enabled).map((m) => m.key);
const stateFile = (): string => join(env.dir, 'state', COLLECTIONS_FILE);

function switched(outcome: CollectionSwitchOutcome): CollectionSwitchResult {
    if (!('switched' in outcome)) throw new Error('a preview came back instead of a switch');
    return outcome.switched;
}

describe('saved collections', () => {
    it('saves the mods as they are and switches back to them later, at once', async () => {
        await installLocal('a');
        await installLocal('b');
        await mods.setEnabled(GAME_ID, 'local:b', false);
        expect(await mods.collections.save(GAME_ID, { name: '  Only   A ' })).toMatchObject([{ info: { name: 'Only A', description: '', author: '', version: '' }, modCount: 1, enabledCount: 1, localCount: 1, shareCount: 0, active: true }]);

        await mods.setAllEnabled(GAME_ID, true);
        expect(await enabledKeys()).toEqual(['local:a', 'local:b']);
        expect((await mods.collections.list(GAME_ID))[0]?.active).toBe(false);
        const jobs = env.core.jobs.list().length;
        expect(switched(await mods.switchCollection(GAME_ID, 'only a'))).toEqual({ switchedOn: 0, switchedOff: 1, failed: [], missing: 0, error: null });
        expect(await enabledKeys()).toEqual(['local:a']);
        // Only switches: no job, nothing downloaded.
        expect(env.core.jobs.list().length).toBe(jobs);
        expect(env.downloads).toEqual([]);
    });

    it('records what the collection says about itself, the mods that are switched on in the installed order, and the loaders in use', async () => {
        await installNexus(2, 21);
        await installLocal('mine');
        await installNexus(1, 11);
        await mods.setEnabled(GAME_ID, 'nexus:1', false);
        env.modloaders.push(
            { kind: 'ue4ss', state: 'installed', required: true, installedVersion: 'v3.0.1', installedFrom: 'github', external: false, needsNexusLink: false, nexusUrl: null },
            { kind: 'dna', state: 'notInstalled', required: false, installedVersion: null, installedFrom: null, external: false, needsNexusLink: false, nexusUrl: null },
        );
        const info = { name: 'Co-op\u202E Night', description: 'First line\r\nsecond\u0007 line', author: 'Dekita', version: '1.2' };
        expect(await mods.collections.save(GAME_ID, info)).toMatchObject([
            { info: { name: 'Co-op Night', description: 'First line\nsecond  line', author: 'Dekita', version: '1.2' }, loaders: [{ kind: 'ue4ss', version: 'v3.0.1' }], modCount: 2, enabledCount: 2, localCount: 1, shareCount: 1 },
        ]);
        const stored = JSON.parse(readFileSync(stateFile(), 'utf8'));
        expect(stored.version).toBe(2);
        expect(stored.games[GAME_ID][0].mods).toEqual([
            // Mod 1 is switched off: it is not part of the collection.
            { modId: 2, fileId: 21, name: 'Nexus Mod 2', version: '21.0', enabled: true },
        ]);
        expect(stored.games[GAME_ID][0].local).toEqual([{ modKey: 'local:mine', name: 'mine', enabled: true }]);
    });

    it('switches off mods installed since it was saved, and says which listed mods are gone', async () => {
        await installLocal('a');
        await mods.collections.save(GAME_ID, { name: 'All' });
        await installLocal('later');
        expect(switched(await mods.switchCollection(GAME_ID, 'All'))).toMatchObject({ switchedOff: 1, missing: 0 });
        expect(await state()).toEqual([
            ['local:a', true],
            ['local:later', false],
        ]);
        // A mod added from a file cannot be installed again by the app: reported, and the rest still switches.
        await mods.uninstall(GAME_ID, 'local:a');
        expect(switched(await mods.switchCollection(GAME_ID, 'All'))).toMatchObject({ switchedOn: 0, switchedOff: 0, missing: 1 });
    });

    it('replaces by name, deletes, and refuses a nameless or unknown one', async () => {
        await installLocal('a');
        await mods.collections.save(GAME_ID, { name: 'All' });
        await installLocal('b');
        expect((await mods.collections.save(GAME_ID, { name: 'ALL', author: 'me' })).map((c) => [c.info.name, c.info.author, c.modCount])).toEqual([['ALL', 'me', 2]]);
        expect(await mods.collections.remove(GAME_ID, 'all')).toEqual([]);
        await expect(mods.switchCollection(GAME_ID, 'All')).rejects.toMatchObject({ code: 'NOT_FOUND' });
        await expect(mods.collections.remove(GAME_ID, 'All')).rejects.toMatchObject({ code: 'NOT_FOUND' });
        await expect(mods.collections.save(GAME_ID, { name: '   ' })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
        await expect(mods.exportCollection(GAME_ID, 'All')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('brings a collection up to date with the mods as they are now, keeping what it says about itself', async () => {
        await installLocal('a');
        await mods.collections.save(GAME_ID, { name: 'Mine', description: 'For Fridays', author: 'me', version: '2.0' });
        await installLocal('b');
        await mods.setEnabled(GAME_ID, 'local:a', false);
        const [updated] = await mods.collections.update(GAME_ID, 'mine');
        expect(updated).toMatchObject({ info: { name: 'Mine', description: 'For Fridays', author: 'me', version: '2.0' }, modCount: 1, enabledCount: 1, active: true });
        // The mod that was switched off since has left the collection; the new one is in.
        expect((await mods.collections.get(GAME_ID, 'Mine')).local.map((m) => [m.modKey, m.enabled])).toEqual([['local:b', true]]);
        await expect(mods.collections.update(GAME_ID, 'Nope')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('has room for a fixed number of collections per game', async () => {
        for (let i = 0; i < MAX_COLLECTIONS; i++) await mods.collections.save(GAME_ID, { name: `c${i}` });
        await expect(mods.collections.save(GAME_ID, { name: 'one more' })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
        // Saving over one of them still works.
        await expect(mods.collections.save(GAME_ID, { name: 'C0' })).resolves.toHaveLength(MAX_COLLECTIONS);
    });

    it('never changes a mod’s version when switching: an updated mod stays updated', async () => {
        await installNexus(1, 11);
        await mods.collections.save(GAME_ID, { name: 'Mine' });
        await installNexus(1, 12);
        expect((await mods.list(GAME_ID)).map((m) => m.nexus?.fileId)).toEqual([12]);
        await mods.setEnabled(GAME_ID, 'nexus:1', false);
        expect(switched(await mods.switchCollection(GAME_ID, 'Mine'))).toMatchObject({ switchedOn: 1 });
        expect((await mods.list(GAME_ID)).map((m) => [m.nexus?.fileId, m.enabled])).toEqual([[12, true]]);
        expect((await mods.collections.list(GAME_ID))[0]?.active).toBe(true);
    });

    it('gives a preview instead of switching when a mod it switches on is not installed, and applying that installs it', async () => {
        await installNexus(1, 11);
        await installNexus(2, 21);
        await installLocal('mine');
        await mods.setEnabled(GAME_ID, 'nexus:2', false);
        await mods.collections.save(GAME_ID, { name: 'Three' });
        await mods.uninstall(GAME_ID, 'nexus:1');
        await mods.uninstall(GAME_ID, 'nexus:2');
        await mods.setEnabled(GAME_ID, 'local:mine', false);

        const outcome = await mods.switchCollection(GAME_ID, 'Three');
        if (!('plan' in outcome)) throw new Error('switched without a preview');
        // Nothing has changed, and the mod it switches off that is gone is not brought back.
        expect(await state()).toEqual([['local:mine', false]]);
        expect(outcome.plan).toMatchObject({ title: 'Three', info: { name: 'Three' } });
        expect(outcome.plan.items.map((i) => [i.modKey, i.action, i.switch])).toEqual([
            ['nexus:1', 'install', null],
            ['local:mine', 'keep', 'on'],
        ]);
        await env.waitJob((await mods.applyPlan({ planId: outcome.plan.planId, removeUnlisted: false })).jobId);
        expect(await state()).toEqual([
            ['local:mine', true],
            ['nexus:1', true],
        ]);
        // Applying one of the game's own collections does not save it a second time.
        expect((await mods.collections.list(GAME_ID)).map((c) => c.info.name)).toEqual(['Three']);
    });

    it('gives a preview when a mod loader it was saved with is no longer installed', async () => {
        await installLocal('a');
        env.modloaders.push({ kind: 'ue4ss', state: 'installed', required: true, installedVersion: 'v3', installedFrom: 'github', external: false, needsNexusLink: false, nexusUrl: null });
        await mods.collections.save(GAME_ID, { name: 'With loader' });
        expect('switched' in (await mods.switchCollection(GAME_ID, 'With loader'))).toBe(true);
        Object.assign(env.modloaders[0]!, { state: 'notInstalled', installedVersion: null });
        const outcome = await mods.switchCollection(GAME_ID, 'With loader');
        expect('plan' in outcome && outcome.plan.loaders).toEqual([{ kind: 'ue4ss', version: 'v3', installedVersion: null, state: 'install' }]);
    });
});

describe('exporting a saved collection', () => {
    it('writes a collection file with the Nexus mods that are switched on, the loaders and no local mods', async () => {
        await installNexus(1, 11);
        await installNexus(2, 21);
        await installLocal('mine');
        await mods.setEnabled(GAME_ID, 'nexus:2', false);
        env.modloaders.push({ kind: 'ue4ss', state: 'installed', required: true, installedVersion: 'v3.0.1', installedFrom: 'github', external: false, needsNexusLink: false, nexusUrl: null });
        await mods.collections.save(GAME_ID, { name: 'Co-op Night', description: 'For Friday.', author: 'Dekita', version: '1.2' });
        const { json, name } = await mods.exportCollection(GAME_ID, 'co-op night');
        expect(name).toBe('Co-op Night');
        expect(JSON.parse(json)).toEqual({
            format: 'ue-mod-hub.collection',
            version: 1,
            gameKey: 'palworld',
            info: { name: 'Co-op Night', description: 'For Friday.', author: 'Dekita', version: '1.2' },
            loaders: [{ kind: 'ue4ss', version: 'v3.0.1' }],
            mods: [
                { modId: 1, fileId: 11, name: 'Nexus Mod 1', version: '11.0', enabled: true },
            ],
        });
        // What is written is what the reader accepts.
        expect(parseCollection(json).mods).toHaveLength(1);
    });

    it('names the file each mod has now, and refuses a collection with nothing from Nexus Mods', async () => {
        await installNexus(1, 11);
        await mods.collections.save(GAME_ID, { name: 'Mine' });
        await installNexus(1, 12);
        expect(JSON.parse((await mods.exportCollection(GAME_ID, 'Mine')).json).mods).toEqual([{ modId: 1, fileId: 12, name: 'Nexus Mod 1', version: '12.0', enabled: true }]);
        // No longer installed: the file it was saved with.
        await mods.uninstall(GAME_ID, 'nexus:1');
        expect(JSON.parse((await mods.exportCollection(GAME_ID, 'Mine')).json).mods).toEqual([{ modId: 1, fileId: 11, name: 'Nexus Mod 1', version: '11.0', enabled: true }]);

        await installLocal('only-local');
        await mods.collections.save(GAME_ID, { name: 'Local' });
        await expect(mods.exportCollection(GAME_ID, 'Local')).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    });
});

describe('profiles from before collections', () => {
    const writeProfiles = (profiles: { name: string; modKeys: string[]; savedAt: string }[], other: Record<string, unknown> = {}): void => {
        mkdirSync(join(env.dir, 'state'), { recursive: true });
        writeFileSync(stateFile(), JSON.stringify({ version: 1, games: { [GAME_ID]: profiles, ...other } }));
    };

    it('turns a profile into a collection of the mods it had switched on, keeping every key', () => {
        expect(profileToCollection({ name: 'Co-op', modKeys: ['nexus:7', 'nexus:7:71', 'local:mine', 'nexus:7', 'something-else', 'nexus:0', 'nexus:99999999999'], savedAt: '2025-01-01T00:00:00.000Z' })).toEqual({
            name: 'Co-op',
            description: '',
            author: '',
            version: '',
            loaders: [],
            savedAt: '2025-01-01T00:00:00.000Z',
            mods: [
                { modId: 7, fileId: null, enabled: true },
                { modId: 7, fileId: 71, enabled: true },
            ],
            local: [
                { modKey: 'local:mine', enabled: true },
                { modKey: 'something-else', enabled: true },
                { modKey: 'nexus:0', enabled: true },
                { modKey: 'nexus:99999999999', enabled: true },
            ],
        });
    });

    it('lists every profile as a collection and switches to one exactly as before', async () => {
        await installNexus(1, 11);
        await installNexus(2, 21);
        await installLocal('a');
        await installLocal('b');
        writeProfiles([
            { name: 'Co-op', modKeys: ['nexus:1', 'local:a', 'local:gone'], savedAt: '2025-01-01T00:00:00.000Z' },
            { name: 'Everything', modKeys: ['nexus:1', 'nexus:2', 'local:a', 'local:b'], savedAt: '2025-02-01T00:00:00.000Z' },
        ]);
        expect((await mods.collections.list(GAME_ID)).map((c) => [c.info.name, c.modCount, c.enabledCount, c.savedAt, c.active])).toEqual([
            ['Co-op', 3, 3, '2025-01-01T00:00:00.000Z', false],
            ['Everything', 4, 4, '2025-02-01T00:00:00.000Z', true],
        ]);
        // Reading alone leaves the file as it was.
        expect(JSON.parse(readFileSync(stateFile(), 'utf8')).version).toBe(1);

        // What the profile did: its mods on, every other mod off, the one that is gone reported; nothing installed.
        expect(switched(await mods.switchCollection(GAME_ID, 'co-op'))).toEqual({ switchedOn: 0, switchedOff: 2, failed: [], missing: 1, error: null });
        expect(await enabledKeys()).toEqual(['local:a', 'nexus:1']);
        expect((await mods.collections.list(GAME_ID)).map((c) => c.active)).toEqual([false, false]);
        expect(switched(await mods.switchCollection(GAME_ID, 'Everything'))).toMatchObject({ switchedOn: 2, switchedOff: 0, missing: 0 });
        expect(env.downloads).toHaveLength(2);
    });

    it('keeps every profile of every game when the file is next written', async () => {
        await installLocal('a');
        writeProfiles([{ name: 'Old One', modKeys: ['local:a', 'nexus:5'], savedAt: '2025-01-01T00:00:00.000Z' }], {
            'other.steam.game': [{ name: 'Elsewhere', modKeys: ['nexus:9:91'], savedAt: '2025-03-01T00:00:00.000Z' }],
        });
        await mods.collections.save(GAME_ID, { name: 'New One' });
        const file = JSON.parse(readFileSync(stateFile(), 'utf8'));
        expect(file.version).toBe(2);
        expect(file.games[GAME_ID].map((c: { name: string }) => c.name)).toEqual(['Old One', 'New One']);
        expect(file.games[GAME_ID][0]).toMatchObject({ mods: [{ modId: 5, fileId: null, enabled: true }], local: [{ modKey: 'local:a', enabled: true }], savedAt: '2025-01-01T00:00:00.000Z' });
        expect(file.games['other.steam.game']).toMatchObject([{ name: 'Elsewhere', mods: [{ modId: 9, fileId: 91, enabled: true }], local: [] }]);
        // And it still switches.
        expect(switched(await mods.switchCollection(GAME_ID, 'Old One'))).toMatchObject({ missing: 1 });
    });

    it('exports a profile’s Nexus mods with the files installed now, and leaves out the ones it cannot name', async () => {
        await installNexus(1, 11);
        await installLocal('a');
        writeProfiles([{ name: 'Old', modKeys: ['nexus:1', 'nexus:2', 'local:a'], savedAt: '2025-01-01T00:00:00.000Z' }]);
        expect((await mods.collections.list(GAME_ID))[0]).toMatchObject({ modCount: 3, localCount: 1, shareCount: 1 });
        expect(JSON.parse((await mods.exportCollection(GAME_ID, 'Old')).json).mods).toEqual([{ modId: 1, fileId: 11, name: 'Nexus Mod 1', version: '11.0', enabled: true }]);
    });

    it('starts with no collections when the file cannot be read, and still lists them for a game whose folder is gone', async () => {
        mkdirSync(join(env.dir, 'state'), { recursive: true });
        writeFileSync(stateFile(), '{ not json');
        expect(await mods.collections.list(GAME_ID)).toEqual([]);
        expect(existsSync(stateFile())).toBe(true);
        writeProfiles([], { 'gone.steam.game': [{ name: 'Kept', modKeys: ['nexus:1'], savedAt: '2025-01-01T00:00:00.000Z' }] });
        expect(await mods.collections.list('gone.steam.game')).toMatchObject([{ info: { name: 'Kept' }, modCount: 1, active: false }]);
    });
});
