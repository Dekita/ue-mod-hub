import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildZip } from '../archive/testing/zip-writer';
import type { ZipEntrySpec } from '../archive/testing/zip-writer';
import { MANIFEST_FILE } from './manifest';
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
const read = (rel: string): string => readFileSync(game(rel), 'utf8');

async function writeArchive(name: string, entries: ZipEntrySpec[]): Promise<string> {
    const path = join(env.dir, 'downloads', name);
    await placeFile(path, buildZip(entries));
    return path;
}

async function installLocal(name: string, entries: ZipEntrySpec[], options: { modName?: string; target?: 'auto' | 'movies' } = {}): Promise<void> {
    const archivePath = await writeArchive(name, entries);
    const ref = await mods.installLocal({ gameId: GAME_ID, archivePath, name: options.modName, target: options.target });
    await env.waitJob(ref.jobId);
}

function addNexusFile(modId: number, fileId: number, entries: ZipEntrySpec[], overrides: Parameters<typeof nexusFile>[1] = {}): void {
    const list = env.nexusFiles.get(modId) ?? [];
    list.push({ file: nexusFile(fileId, { fileName: `Mod${modId}-${modId}-${fileId}.zip`, ...overrides }), archive: buildZip(entries) });
    env.nexusFiles.set(modId, list);
}

async function installNexus(modId: number, fileId: number, nxmToken?: string): Promise<void> {
    const ref = await mods.installNexus({ gameId: GAME_ID, modId, fileId, nxmToken });
    await env.waitJob(ref.jobId);
}

const manifestJson = (): { mods: { key: string; enabled: boolean; nexus: { fileId: number } | null; files: { path: string }[] }[] } =>
    JSON.parse(readFileSync(join(env.gameRoot, MANIFEST_FILE), 'utf8'));

describe('install / uninstall', () => {
    it('installs a local pak mod, records it and cleans up staging', async () => {
        await installLocal('Cool.zip', [{ name: 'Cool-1.0/Cool_P.pak', data: 'pak' }, { name: 'Cool-1.0/readme.txt', data: 'hi' }], { modName: 'Cool Mod' });
        expect(read('Pal/Content/Paks/~mods/Cool_P.pak')).toBe('pak');
        const [mod] = await mods.list(GAME_ID);
        expect(mod).toMatchObject({ key: 'local:cool-mod', name: 'Cool Mod', enabled: true, target: 'pakMods', archiveAvailable: true, fileCount: 1 });
        expect(mod?.files).toEqual(['Pal/Content/Paks/~mods/Cool_P.pak']);
        expect(readdirSync(env.tempDir)).toEqual([]);
        expect(env.events).toContainEqual({ event: 'mods.changed', payload: { gameId: GAME_ID } });
        expect(await mods.counts(GAME_ID)).toEqual({ installed: 1, enabled: 1 });
    });

    it('uninstalls, tolerating files the user already deleted, and prunes empty folders', async () => {
        await installLocal('Lua.zip', [
            { name: 'MyLua/Scripts/main.lua', data: 'print(1)' },
            { name: 'MyLua/Scripts/lib/util.lua', data: 'x' },
            { name: 'MyLua/enabled.txt', data: '' },
        ]);
        expect(read('Pal/Binaries/Win64/Mods/MyLua/Scripts/main.lua')).toBe('print(1)');
        await rm(game('Pal/Binaries/Win64/Mods/MyLua/Scripts/lib/util.lua'));
        await mods.uninstall(GAME_ID, 'local:lua');
        expect(existsSync(game('Pal/Binaries/Win64/Mods/MyLua'))).toBe(false);
        expect(existsSync(game('Pal/Binaries/Win64'))).toBe(true);
        expect(await mods.list(GAME_ID)).toEqual([]);
    });

    it('backs up an overwritten original and restores it on uninstall', async () => {
        await placeFile(game('Pal/Content/Movies/Intro.bk2'), 'ORIGINAL');
        await installLocal('Movie.zip', [{ name: 'Intro.bk2', data: 'MODDED' }]);
        expect(read('Pal/Content/Movies/Intro.bk2')).toBe('MODDED');
        await mods.uninstall(GAME_ID, 'local:movie');
        expect(read('Pal/Content/Movies/Intro.bk2')).toBe('ORIGINAL');
        expect(existsSync(game('uemodhub-backups'))).toBe(false);
    });

    it('installs fine when there is nothing to back up', async () => {
        await installLocal('Movie.zip', [{ name: 'Movies/New.bk2', data: 'MODDED' }]);
        expect(read('Pal/Content/Movies/New.bk2')).toBe('MODDED');
        await mods.uninstall(GAME_ID, 'local:movie');
        expect(existsSync(game('Pal/Content/Movies/New.bk2'))).toBe(false);
    });

    it('rolls back everything when a file cannot be placed mid-install', async () => {
        await placeFile(game('Pal/Content/Paks/~mods/a.pak'), 'ORIGINAL-A');
        // A folder where the second file should go makes placement fail after the first file moved.
        await mkdir(game('Pal/Content/Paks/~mods/b.pak'), { recursive: true });
        const archivePath = await writeArchive('Bad.zip', [
            { name: 'a.pak', data: 'NEW-A' },
            { name: 'b.pak', data: 'NEW-B' },
        ]);
        const ref = await mods.installLocal({ gameId: GAME_ID, archivePath });
        await expect(env.waitJob(ref.jobId)).rejects.toMatchObject({ code: 'FILE_CONFLICT' });
        expect(read('Pal/Content/Paks/~mods/a.pak')).toBe('ORIGINAL-A');
        expect(existsSync(game('uemodhub-backups'))).toBe(false);
        expect(existsSync(join(env.gameRoot, MANIFEST_FILE))).toBe(false);
        expect(readdirSync(env.tempDir)).toEqual([]);
    });

    it('refuses files owned by another enabled mod and names it', async () => {
        await installLocal('A.zip', [{ name: 'shared.pak', data: 'A' }], { modName: 'Mod A' });
        const archivePath = await writeArchive('B.zip', [{ name: 'other.pak', data: 'B' }, { name: 'shared.pak', data: 'B' }]);
        const ref = await mods.installLocal({ gameId: GAME_ID, archivePath, name: 'Mod B' });
        await expect(env.waitJob(ref.jobId)).rejects.toMatchObject({ code: 'FILE_CONFLICT', message: expect.stringContaining('Mod A') });
        expect(read('Pal/Content/Paks/~mods/shared.pak')).toBe('A');
        expect(existsSync(game('Pal/Content/Paks/~mods/other.pak'))).toBe(false);
    });

    it('rejects unsafe archives without writing outside the staging folder', async () => {
        const archivePath = await writeArchive('Evil.zip', [{ name: 'ok.pak', data: 'x' }, { name: '../../../evil.txt', data: 'bad' }]);
        const ref = await mods.installLocal({ gameId: GAME_ID, archivePath });
        await expect(env.waitJob(ref.jobId)).rejects.toMatchObject({ code: 'ARCHIVE_UNSAFE' });
        expect(existsSync(join(env.dir, 'evil.txt'))).toBe(false);
        expect(existsSync(join(env.tempDir, '..', 'evil.txt'))).toBe(false);
        expect(existsSync(game('Pal/Content/Paks/~mods/ok.pak'))).toBe(false);
    });

    it('reports an archive with nothing installable', async () => {
        const archivePath = await writeArchive('Docs.zip', [{ name: 'readme.txt', data: 'x' }]);
        const ref = await mods.installLocal({ gameId: GAME_ID, archivePath });
        await expect(env.waitJob(ref.jobId)).rejects.toMatchObject({ code: 'ARCHIVE_INVALID' });
    });
});

describe('enable / disable', () => {
    it('disables (keeping the record) and re-enables from the cached archive', async () => {
        await installLocal('A.zip', [{ name: 'a.pak', data: 'A' }]);
        await mods.setEnabled(GAME_ID, 'local:a', false);
        expect(existsSync(game('Pal/Content/Paks/~mods/a.pak'))).toBe(false);
        expect((await mods.list(GAME_ID))[0]).toMatchObject({ enabled: false });
        await mods.setEnabled(GAME_ID, 'local:a', true);
        expect(read('Pal/Content/Paks/~mods/a.pak')).toBe('A');
    });

    it('fails with ARCHIVE_MISSING when the cached archive is gone', async () => {
        await installLocal('A.zip', [{ name: 'a.pak', data: 'A' }]);
        await mods.setEnabled(GAME_ID, 'local:a', false);
        const [cached] = await mods.cacheList();
        expect(cached?.inUseBy).toEqual(['local:a']);
        await mods.cacheDelete(cached?.id ?? '');
        expect((await mods.list(GAME_ID))[0]).toMatchObject({ archiveAvailable: false });
        await expect(mods.setEnabled(GAME_ID, 'local:a', true)).rejects.toMatchObject({ code: 'ARCHIVE_MISSING' });
    });

    it('disableAll returns the keys it disabled and enable restores them', async () => {
        await installLocal('A.zip', [{ name: 'a.pak', data: 'A' }]);
        await installLocal('B.zip', [{ name: 'b.pak', data: 'B' }]);
        await mods.setEnabled(GAME_ID, 'local:b', false);
        const keys = await mods.disableAll(GAME_ID);
        expect(keys).toEqual(['local:a']);
        expect(await mods.counts(GAME_ID)).toEqual({ installed: 2, enabled: 0 });
        await mods.enable(GAME_ID, keys);
        expect(await mods.counts(GAME_ID)).toEqual({ installed: 2, enabled: 1 });
        expect(read('Pal/Content/Paks/~mods/a.pak')).toBe('A');
    });

    it('ignores conflicts with disabled mods', async () => {
        await installLocal('A.zip', [{ name: 'x.pak', data: 'A' }], { modName: 'A' });
        await mods.setEnabled(GAME_ID, 'local:a', false);
        await installLocal('B.zip', [{ name: 'x.pak', data: 'B' }], { modName: 'B' });
        expect(read('Pal/Content/Paks/~mods/x.pak')).toBe('B');
        await expect(mods.setEnabled(GAME_ID, 'local:a', true)).rejects.toMatchObject({ code: 'FILE_CONFLICT' });
    });
});

describe('nexus installs', () => {
    it('downloads into the cache layout and installs', async () => {
        addNexusFile(10, 100, [{ name: 'Thing/Thing_P.pak', data: 'v1' }]);
        await installNexus(10, 100);
        expect(env.downloads).toEqual(['10-100']);
        expect(existsSync(join(env.cacheDir, 'archives', 'palworld', '10-100-Mod10-10-100.zip'))).toBe(true);
        expect((await mods.list(GAME_ID))[0]).toMatchObject({ key: 'nexus:10', name: 'Nexus Mod 10', nexus: { modId: 10, fileId: 100 }, archiveAvailable: true });
        // Same file again: nothing to do, no second download.
        await installNexus(10, 100);
        expect(env.downloads).toEqual(['10-100']);
    });

    it('replaces an installed mod with a different file', async () => {
        addNexusFile(10, 100, [{ name: 'Old_P.pak', data: 'v1' }]);
        addNexusFile(10, 101, [{ name: 'New_P.pak', data: 'v2' }], { version: '2.0' });
        await installNexus(10, 100);
        await installNexus(10, 101);
        expect(existsSync(game('Pal/Content/Paks/~mods/Old_P.pak'))).toBe(false);
        expect(read('Pal/Content/Paks/~mods/New_P.pak')).toBe('v2');
        expect(manifestJson().mods).toHaveLength(1);
        expect(manifestJson().mods[0]?.nexus?.fileId).toBe(101);
    });

    it('keeps the old version when the replacement fails', async () => {
        await installLocal('Other.zip', [{ name: 'taken.pak', data: 'other' }], { modName: 'Other' });
        addNexusFile(10, 100, [{ name: 'Old_P.pak', data: 'v1' }]);
        addNexusFile(10, 101, [{ name: 'New_P.pak', data: 'v2' }, { name: 'taken.pak', data: 'v2' }]);
        await installNexus(10, 100);
        await expect(installNexus(10, 101)).rejects.toMatchObject({ code: 'FILE_CONFLICT' });
        expect(read('Pal/Content/Paks/~mods/Old_P.pak')).toBe('v1');
        expect(existsSync(game('Pal/Content/Paks/~mods/New_P.pak'))).toBe(false);
        expect(manifestJson().mods.find((m) => m.key === 'nexus:10')?.nexus?.fileId).toBe(100);
    });

    it('restores the old version when the new one fails after the old was moved aside', async () => {
        addNexusFile(10, 100, [{ name: 'Old_P.pak', data: 'v1' }, { name: 'Shared.pak', data: 'v1' }]);
        addNexusFile(10, 101, [{ name: 'Shared.pak', data: 'v2' }, { name: 'zblock.pak', data: 'v2' }]);
        await installNexus(10, 100);
        await mkdir(game('Pal/Content/Paks/~mods/zblock.pak'));
        await expect(installNexus(10, 101)).rejects.toMatchObject({ code: 'FILE_CONFLICT' });
        expect(read('Pal/Content/Paks/~mods/Old_P.pak')).toBe('v1');
        expect(read('Pal/Content/Paks/~mods/Shared.pak')).toBe('v1');
        const record = manifestJson().mods[0];
        expect(record?.nexus?.fileId).toBe(100);
        expect(record?.files.map((f) => f.path).sort()).toEqual(['Pal/Content/Paks/~mods/Old_P.pak', 'Pal/Content/Paks/~mods/Shared.pak']);
        expect(existsSync(game('uemodhub-backups'))).toBe(false);
    });

    it('reuses an archive from the old flat cache layout', async () => {
        addNexusFile(10, 100, [{ name: 'a.pak', data: 'flat' }]);
        await placeFile(join(env.cacheDir, 'Mod10-10-100.zip'), buildZip([{ name: 'a.pak', data: 'flat' }]));
        await installNexus(10, 100);
        expect(env.downloads).toEqual([]);
        expect(read('Pal/Content/Paks/~mods/a.pak')).toBe('flat');
    });

    it('sanitises untrusted file names from Nexus', async () => {
        addNexusFile(10, 100, [{ name: 'a.pak', data: 'x' }], { fileName: '..\\..\\evil:name?.zip' });
        await installNexus(10, 100);
        expect(readdirSync(join(env.cacheDir, 'archives', 'palworld'))).toEqual(['10-100-evil_name_.zip']);
    });

    it('checks that an nxm token matches the request', async () => {
        addNexusFile(10, 100, [{ name: 'a.pak', data: 'x' }]);
        env.nxmTokens.set('tok', { gameSlug: 'palworld', modId: 10, fileId: 999, key: 'k', expires: 1 });
        await expect(mods.installNexus({ gameId: GAME_ID, modId: 10, fileId: 100, nxmToken: 'tok' })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
        await expect(mods.installNexus({ gameId: GAME_ID, modId: 10, fileId: 100, nxmToken: 'gone' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
        env.nexusState = { hasKey: true, account: null, rateLimits: null };
        env.nxmTokens.set('ok', { gameSlug: 'palworld', modId: 10, fileId: 100, key: 'k', expires: 1 });
        await installNexus(10, 100, 'ok');
        expect(read('Pal/Content/Paks/~mods/a.pak')).toBe('x');
    });
});

describe('verify / repair / updates', () => {
    it('reports missing and modified files and repairs them', async () => {
        await installLocal('A.zip', [{ name: 'a.pak', data: 'A' }, { name: 'b.pak', data: 'B' }]);
        await rm(game('Pal/Content/Paks/~mods/a.pak'));
        await writeFile(game('Pal/Content/Paks/~mods/b.pak'), 'X');
        const [report] = await mods.verify(GAME_ID);
        expect(report).toMatchObject({ ok: false, missing: ['Pal/Content/Paks/~mods/a.pak'], modified: ['Pal/Content/Paks/~mods/b.pak'] });
        const ref = await mods.repair(GAME_ID, 'local:a');
        await env.waitJob(ref.jobId);
        expect(read('Pal/Content/Paks/~mods/a.pak')).toBe('A');
        expect(read('Pal/Content/Paks/~mods/b.pak')).toBe('B');
        expect((await mods.verify(GAME_ID, 'local:a'))[0]?.ok).toBe(true);
    });

    it('finds newer main files', async () => {
        addNexusFile(10, 100, [{ name: 'a.pak', data: 'x' }], { version: '1.0' });
        await installNexus(10, 100);
        expect(await mods.checkUpdates(GAME_ID)).toEqual([]);
        addNexusFile(10, 105, [{ name: 'a.pak', data: 'y' }], { version: '1.1' });
        expect(await mods.checkUpdates(GAME_ID)).toEqual([
            expect.objectContaining({ modKey: 'nexus:10', installedFileId: 100, latestFileId: 105, latestVersion: '1.1' }),
        ]);
    });
});

describe('local archives', () => {
    it('validates renderer-supplied paths', async () => {
        await expect(mods.checkLocalArchive('relative.zip')).rejects.toMatchObject({ code: 'INVALID_ARGS' });
        await expect(mods.checkLocalArchive(join(env.dir, 'missing.zip'))).rejects.toMatchObject({ code: 'ARCHIVE_MISSING' });
        await placeFile(join(env.dir, 'x.exe'), 'MZ');
        await expect(mods.checkLocalArchive(join(env.dir, 'x.exe'))).rejects.toMatchObject({ code: 'ARCHIVE_INVALID' });
        await mkdir(join(env.dir, 'folder.zip'));
        await expect(mods.checkLocalArchive(join(env.dir, 'folder.zip'))).rejects.toMatchObject({ code: 'ARCHIVE_INVALID' });
        await expect(mods.checkLocalArchive('\\\\server\\share\\x.zip')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    });

    it('previews an archive including logic-mod detection, without changing anything', async () => {
        const archivePath = await writeArchive('Logic_Mod.zip', [{ name: 'Logic/BP_P.pak', data: Buffer.from('....ModActor.uasset....') }, { name: 'readme.md', data: 'x' }]);
        const preview = await mods.previewLocal({ gameId: GAME_ID, archivePath });
        expect(preview).toMatchObject({ suggestedName: 'Logic Mod', suggestedTarget: 'logicMods', skipped: [{ path: 'readme.md', reason: "Outside the mod's folder" }] });
        expect(preview.entries.map((e) => e.path)).toEqual(['Logic/', 'Logic/BP_P.pak', 'readme.md']);
        expect(existsSync(join(env.gameRoot, MANIFEST_FILE))).toBe(false);
        expect(readdirSync(env.tempDir)).toEqual([]);
    });

    it('never modifies the source archive', async () => {
        const archivePath = await writeArchive('A.zip', [{ name: 'a.pak', data: 'A' }]);
        const before = await readFile(archivePath);
        const ref = await mods.installLocal({ gameId: GAME_ID, archivePath });
        await env.waitJob(ref.jobId);
        expect(await readFile(archivePath)).toEqual(before);
    });
});

describe('legacy config', () => {
    it('lists mods from palhub.config.json without touching it', async () => {
        const legacy = {
            mods: {
                '489': {
                    root: join(env.gameRoot, 'Pal', 'Content', 'Paks', '~mods'),
                    version: '2.3',
                    file_id: 6181,
                    file_name: 'DekPalDetails-489-2-3-1719888927.zip',
                    entries: ['DekPalDetails_P.pak'],
                },
            },
            ue4ss: { version: 'x' },
        };
        const text = JSON.stringify(legacy);
        await writeFile(join(env.gameRoot, 'palhub.config.json'), text);
        await placeFile(game('Pal/Content/Paks/~mods/DekPalDetails_P.pak'), 'p');
        const [mod] = await mods.list(GAME_ID);
        expect(mod).toMatchObject({ key: 'nexus:489', name: 'DekPalDetails', version: '2.3', target: 'pakMods', files: ['Pal/Content/Paks/~mods/DekPalDetails_P.pak'] });
        await mods.uninstall(GAME_ID, 'nexus:489');
        expect(existsSync(game('Pal/Content/Paks/~mods/DekPalDetails_P.pak'))).toBe(false);
        expect(readFileSync(join(env.gameRoot, 'palhub.config.json'), 'utf8')).toBe(text);
        expect(await mods.list(GAME_ID)).toEqual([]);
    });
});
