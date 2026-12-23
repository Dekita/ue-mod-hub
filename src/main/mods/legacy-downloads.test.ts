/*
 * Moving the old app's downloads (flat in the cache folder, listed in its palhub.config.json) into
 * the cache folders, and pointing the mod records that use them at the new place.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildZip } from '../archive/testing/zip-writer';
import { createFullModsService } from './service';
import type { FullModsService } from './service';
import { GAME_ID, createFakeEnv, placeFile } from './testing/fake-env';
import type { FakeEnv } from './testing/fake-env';

let env: FakeEnv;
let mods: FullModsService;
beforeEach(async () => {
    env = await createFakeEnv();
    mods = createFullModsService(env.core);
});
afterEach(async () => {
    await env.cleanup();
});

const ZIP = 'DekPalDetails-489-2-3-1719888927.zip';
const MOVED = `palworld/mods/489-6181-${ZIP}`;

async function oldAppSetup(): Promise<void> {
    await placeFile(join(env.cacheDir, ZIP), buildZip([{ name: 'DekPalDetails_P.pak', data: 'pak' }]));
    await placeFile(join(env.cacheDir, 'palhub.config.json'), JSON.stringify({ palworld: { '489': { '6181': { ver: '2.3', zip: ZIP } } } }));
    const record = { root: join(env.gameRoot, 'Pal', 'Content', 'Paks', '~mods'), version: '2.3', file_id: 6181, file_name: ZIP, entries: ['DekPalDetails_P.pak'] };
    await placeFile(join(env.gameRoot, 'palhub.config.json'), JSON.stringify({ mods: { '489': record } }));
    await placeFile(join(env.gameRoot, 'Pal', 'Content', 'Paks', '~mods', 'DekPalDetails_P.pak'), 'pak');
}

describe('old app downloads', () => {
    it('moves them into the cache folders and points the mod records at them', async () => {
        await oldAppSetup();
        expect(await mods.migrateLegacyDownloads()).toBe(1);
        expect(existsSync(join(env.cacheDir, ZIP))).toBe(false);
        expect(existsSync(join(env.cacheDir, ...MOVED.split('/')))).toBe(true);
        // The old records are renamed once the app's own lists are saved.
        expect(existsSync(join(env.cacheDir, 'palhub.config.json.imported'))).toBe(true);
        expect(existsSync(join(env.gameRoot, 'palhub.config.json.imported'))).toBe(true);
        const manifest = JSON.parse(readFileSync(join(env.gameRoot, 'uemodhub.json'), 'utf8')) as { mods: { archive: { ref: string } }[] };
        expect(manifest.mods[0]?.archive.ref).toBe(MOVED);

        const [cached] = await mods.cacheList();
        expect(cached).toMatchObject({ fileName: ZIP, modId: 489, fileId: 6181, inUseBy: ['nexus:489'] });
        expect((await mods.list(GAME_ID))[0]).toMatchObject({ archiveAvailable: true });
        // Repair re-installs from the moved archive.
        await env.waitJob((await mods.repair(GAME_ID, 'nexus:489')).jobId);
        expect(readFileSync(join(env.gameRoot, 'Pal', 'Content', 'Paks', '~mods', 'DekPalDetails_P.pak'), 'utf8')).toBe('pak');
        // Nothing left to move the second time, also after a restart, and the archive is still there.
        expect(await mods.migrateLegacyDownloads()).toBe(0);
        expect(await createFullModsService(env.core).migrateLegacyDownloads()).toBe(0);
        expect(existsSync(join(env.cacheDir, ...MOVED.split('/')))).toBe(true);
    });

    it("moves 0.11's archives/ and modloader/ folders into the game's mods/ and loaders/", async () => {
        const index = {
            version: 1,
            entries: [
                { ref: 'archives/palworld/10-100-Cool.zip', fileName: 'Cool.zip', sizeBytes: 4, gameKey: 'palworld', nexusSlug: 'palworld', modId: 10, fileId: 100, addedAt: '2026-01-01T00:00:00Z' },
                { ref: 'archives/local/abc123-Mine.zip', fileName: 'Mine.zip', sizeBytes: 4, gameKey: 'palworld', nexusSlug: null, modId: null, fileId: null, addedAt: '2026-01-01T00:00:00Z' },
            ],
        };
        await placeFile(join(env.cacheDir, 'archives', 'index.json'), JSON.stringify(index));
        await placeFile(join(env.cacheDir, 'archives', 'palworld', '10-100-Cool.zip'), 'cool');
        await placeFile(join(env.cacheDir, 'archives', 'local', 'abc123-Mine.zip'), 'mine');
        await placeFile(join(env.cacheDir, 'modloader', 'ue4ss', 'github-v3.0.1-UE4SS_v3.0.1.zip'), 'ue4ss');
        await placeFile(join(env.cacheDir, 'modloader', 'ue4ss', 'github-v2.5.2-UE4SS_v2.5.2.zip'), 'old');
        const loaderRecord = { format: 'uemodhub.modloader', version: 2, appMods: null, loaders: { ue4ss: { files: [], dirs: [], installedVersion: 'v3.0.1', installedFrom: 'github', installedAt: '', backups: [] } } };
        await placeFile(join(env.gameRoot, 'uemodhub.modloader.json'), JSON.stringify(loaderRecord));
        const mod = (key: string, ref: string) => ({ key, source: 'local', name: key, version: '1', enabled: true, target: 'pakMods', requestedTarget: 'auto', nexus: null, archive: { ref, fileName: 'x.zip' }, installedAt: '', gameBuild: null, pictureUrl: null, summary: null, files: [], backups: [] });
        await placeFile(join(env.gameRoot, 'uemodhub.json'), JSON.stringify({ format: 'uemodhub.manifest', version: 1, mods: [mod('local:cool', 'archives/palworld/10-100-Cool.zip'), mod('local:mine', 'archives/local/abc123-Mine.zip')] }));

        expect(await mods.migrateLegacyDownloads()).toBe(2);
        expect(readFileSync(join(env.cacheDir, 'palworld', 'mods', '10-100-Cool.zip'), 'utf8')).toBe('cool');
        expect(readFileSync(join(env.cacheDir, 'palworld', 'mods', 'local-abc123-Mine.zip'), 'utf8')).toBe('mine');
        // The installed loader version is kept for the game; the old shared folder is gone.
        expect(readFileSync(join(env.cacheDir, 'palworld', 'loaders', 'UE4SS-github-v3.0.1-UE4SS_v3.0.1.zip'), 'utf8')).toBe('ue4ss');
        expect(existsSync(join(env.cacheDir, 'modloader'))).toBe(false);
        expect(existsSync(join(env.cacheDir, 'archives'))).toBe(false);
        const manifest = JSON.parse(readFileSync(join(env.gameRoot, 'uemodhub.json'), 'utf8')) as { mods: { archive: { ref: string } }[] };
        expect(manifest.mods.map((m) => m.archive.ref)).toEqual(['palworld/mods/10-100-Cool.zip', 'palworld/mods/local-abc123-Mine.zip']);

        const listed = await mods.cacheList();
        expect(listed.map((a) => [a.fileName, a.kind, a.inUseBy])).toEqual([
            ['Cool.zip', 'mod', ['local:cool']],
            ['github-v3.0.1-UE4SS_v3.0.1.zip', 'loader', ['loader']],
            ['Mine.zip', 'mod', ['local:mine']],
        ]);
    });

    it('caches a loader per game, named after its loader, and only reuses an exact match', async () => {
        const query = { gameKey: 'stellar-blade', loader: 'dna' as const, part: 'profile', version: '1.2', source: 'nexus:site:42:5' };
        const target = mods.loaderArchives.target(query, 'Config.zip');
        expect(target.ref).toBe('stellar-blade/loaders/DNA-Config.zip');
        expect(mods.loaderArchives.target({ ...query, part: null }, 'DNA-1.2-StellarBlade.zip').ref).toBe('stellar-blade/loaders/DNA-1.2-StellarBlade.zip');
        await placeFile(target.absPath, 'cfg');
        await mods.loaderArchives.register(query, target);
        expect((await mods.loaderArchives.find(query))?.absPath).toBe(target.absPath);
        expect(await mods.loaderArchives.find({ ...query, version: '1.3' })).toBeNull();
        expect(await mods.loaderArchives.find({ ...query, gameKey: 'palworld' })).toBeNull();
        expect(await mods.loaderArchives.find({ ...query, source: 'nexus:site:42:6' })).toBeNull();
    });

    it('still finds a moved archive by its old name, for records it could not update', async () => {
        await placeFile(join(env.cacheDir, ZIP), 'zip');
        await placeFile(join(env.cacheDir, 'palhub.config.json'), JSON.stringify({ palworld: { '489': { '6181': { ver: '2.3', zip: ZIP } } } }));
        await mods.migrateLegacyDownloads();
        const fresh = createFullModsService(env.core);
        // A new cache instance learns the old name from the index, and lists the archive once.
        expect((await fresh.cacheList()).map((a) => [a.fileName, a.modId])).toEqual([[ZIP, 489]]);
        // A mod record still naming the old flat file finds the moved archive.
        const record = { key: 'nexus:489', source: 'nexus', name: 'Old', version: '1', enabled: true, target: 'pakMods', requestedTarget: 'auto', nexus: { modId: 489, fileId: 6181 }, archive: { ref: ZIP, fileName: ZIP }, installedAt: '', gameBuild: null, pictureUrl: null, summary: null, files: [], backups: [] };
        await placeFile(join(env.gameRoot, 'uemodhub.json'), JSON.stringify({ format: 'uemodhub.manifest', version: 1, mods: [record] }));
        expect((await fresh.list(GAME_ID))[0]).toMatchObject({ archiveAvailable: true });
        expect((await fresh.cacheList())[0]?.inUseBy).toEqual(['nexus:489']);
    });
});
