/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/modloader/config-safety.test.ts
*
* Tests for what a game config and a record in the game folder can not make a loader install or
* uninstall do: write over the app's own files, lose a game file a patch replaced, delete or move files
* outside the game folder, or lose the player's settings and mod list.
*
*/
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GAME_CATALOG } from '../games/testing/builtin-catalog';
import type { GameDefinition, ModloaderSpec } from '@shared/types';
import type { NexusService, ResolvedGame } from '../core';
import { createFakeCore, makeTempDir, writeTree } from '../testing/fake-core';
import type { FakeCore } from '../testing/fake-core';
import { MANIFEST_FILE, MODLOADER_RECORD_FILE as RECORD_FILE, MOD_JOURNAL_FILE } from '../game-files/app-files';
import * as recordFile from './record';
import { isBackupPath, isRecordedPath, readRecord } from './record';
import { createModloaderManager } from './service';
import type { ModloaderManager } from './service';
import { nexusState, release, resolvedGame } from './testing/fixtures';

let temp: { dir: string; cleanup: () => void };
let fake: FakeCore;
let manager: ModloaderManager;
let game: ResolvedGame;
let root: string;

const def = (key: string): GameDefinition => GAME_CATALOG.find((g) => g.key === key)!;
/** Palworld server's UE4SS: v3.0.1 from GitHub, one setting (General.bUseUObjectArrayCache = false), and the patches given. */
const ue4ss = (patches: Record<string, string> = {}): ModloaderSpec => ({ ...def('palworld').variants.server!.modloaders.find((s) => s.kind === 'ue4ss')!, patches });

const STABLE_API = 'https://api.github.com/repos/UE4SS-RE/RE-UE4SS/releases/tags/v3.0.1';
const STABLE_ASSET = 'https://github.com/o/r/releases/download/v3.0.1/UE4SS_v3.0.1.zip';
const FLAT_ZIP = {
    'dwmapi.dll': 'proxy',
    'UE4SS.dll': 'core',
    'UE4SS-settings.ini': '[General]\nbUseUObjectArrayCache = true\n',
    'Mods/mods.txt': 'BPModLoaderMod : 1\n',
    'Mods/mods.json': '[]',
    'Mods/BPModLoaderMod/Scripts/main.lua': 'original',
};
const NESTED_ZIP = {
    'dwmapi.dll': 'proxy 3.1',
    'ue4ss/UE4SS.dll': 'core 3.1',
    'ue4ss/UE4SS-settings.ini': '[General]\nbUseUObjectArrayCache = true\nNew = 1\n',
    'ue4ss/Mods/mods.txt': 'BPModLoaderMod : 1\nNewBuiltIn : 1\n',
    'ue4ss/Mods/BPModLoaderMod/Scripts/main.lua': 'original 3.1',
};
const PATCH_URL = 'https://patches.example.com/file';
const cache = () => join(fake.settings.cacheDir, 'modloader', 'ue4ss', 'github-v3.0.1-UE4SS_v3.0.1.zip');

beforeEach(async () => {
    temp = makeTempDir('config-safety');
    fake = createFakeCore(temp.dir);
    root = join(temp.dir, 'PalServer');
    writeTree(root, { 'PalServer.exe': '', 'Pal/Binaries/Win64/PalServer-Win64-Shipping-Cmd.exe': 'game', 'Pal/Content/Paks/Pal.pak': '' });
    game = await resolvedGame(def('palworld'), 'server', 'steam', root, [ue4ss()]);
    fake.core.games = {
        configs: { inspectArchive: async () => Promise.reject(new Error('not used')), importArchive: async () => Promise.reject(new Error('not used')) },
        resolve: async () => game,
        refresh: async () => undefined,
        list: async () => [],
        catalog: () => [...GAME_CATALOG],
        findByNexusSlug: async () => null,
        summaries: async () => [],
        launch: async () => undefined,
    };
    fake.core.nexus = { state: () => nexusState(false), pendingNxm: () => [], nxmGrant: () => null } as unknown as NexusService;
    manager = createModloaderManager(fake.core);
    fake.core.modloader = manager;
    fake.remote.set(STABLE_API, release('v3.0.1', 'UE4SS_v3.0.1.zip'));
    fake.remote.set(STABLE_ASSET, 'zip-bytes');
    fake.archives.set(cache(), FLAT_ZIP);
    fake.remote.set(PATCH_URL, 'patched');
});
afterEach(() => {
    vi.restoreAllMocks();
    temp.cleanup();
});

const bin = (...parts: string[]) => join(root, 'Pal', 'Binaries', 'Win64', ...parts);
const text = (file: string) => readFileSync(file, 'utf8');
const withSpec = (spec: ModloaderSpec) => {
    game = { ...game, modloaderSpecs: [spec] };
};
const install = async () => (await manager.install(game.id, 'ue4ss')).done;
const record = () => JSON.parse(text(join(root, RECORD_FILE)));
const jobLogs = () =>
    fake.core.jobs
        .list()
        .flatMap((job) => job.log.map((line) => line.text))
        .join('\n');

describe('a patch of a config', () => {
    it.each([
        RECORD_FILE,
        MANIFEST_FILE,
        MOD_JOURNAL_FILE,
        'UEMODHUB.JSON',
        'uemodhub.json.',
        'uemodhub.modloader.json ',
        '.\\uemodhub.json',
        'uemodhub.backup/ue4ss/Pal/Binaries/Win64/dwmapi.dll',
        'uemodhub-backups/nexus-1/x.pak',
        'palhub.config.json',
    ])("is never written over the app's own %j, and nothing is installed", async (target) => {
        writeTree(root, { [MANIFEST_FILE]: '{"mods":"mine"}' });
        withSpec(ue4ss({ [target]: PATCH_URL }));
        await expect(install()).rejects.toMatchObject({ code: 'ARCHIVE_UNSAFE', message: expect.stringContaining("the app's own files") });
        expect(text(join(root, MANIFEST_FILE))).toBe('{"mods":"mine"}');
        expect(existsSync(join(root, RECORD_FILE))).toBe(false);
        expect(existsSync(join(root, MOD_JOURNAL_FILE))).toBe(false);
        expect(existsSync(join(root, 'uemodhub.backup'))).toBe(false);
        expect(existsSync(join(root, 'uemodhub-backups'))).toBe(false);
        expect(existsSync(bin('dwmapi.dll'))).toBe(false);
        expect(fake.downloadedUrls).not.toContain(PATCH_URL);
    });

    it('saves the game file it replaces, keeps that copy over a reinstall, and puts it back on uninstall', async () => {
        writeTree(root, { 'Pal/Content/Paks/Pal.pak': 'the game’s own pak', 'Engine/Config/Base.ini': 'the game’s own ini' });
        withSpec(ue4ss({ 'Pal/Content/Paks/Pal.pak': PATCH_URL, 'Engine\\Config\\Base.ini': PATCH_URL, 'Pal/Binaries/Win64/Mods/BPModLoaderMod/Scripts/main.lua': PATCH_URL, 'Pal/New/added.lua': PATCH_URL }));
        await install();
        expect(text(join(root, 'Pal/Content/Paks/Pal.pak'))).toBe('patched');
        expect(text(bin('Mods/BPModLoaderMod/Scripts/main.lua'))).toBe('patched');
        // Only what was the game's is saved: not the loader's own file, not a file the patch added.
        expect(record().loaders.ue4ss.backups).toEqual([
            { path: 'Pal/Content/Paks/Pal.pak', backup: 'uemodhub.backup/ue4ss/Pal/Content/Paks/Pal.pak' },
            { path: 'Engine/Config/Base.ini', backup: 'uemodhub.backup/ue4ss/Engine/Config/Base.ini' },
        ]);
        expect(text(join(root, 'uemodhub.backup/ue4ss/Pal/Content/Paks/Pal.pak'))).toBe('the game’s own pak');

        // A reinstall patches the patched file again: the copy that was saved is still the game's own.
        await install();
        expect(record().loaders.ue4ss.backups).toHaveLength(2);
        expect(text(join(root, 'uemodhub.backup/ue4ss/Pal/Content/Paks/Pal.pak'))).toBe('the game’s own pak');

        await manager.uninstall(game.id, 'ue4ss');
        expect(text(join(root, 'Pal/Content/Paks/Pal.pak'))).toBe('the game’s own pak');
        expect(text(join(root, 'Engine/Config/Base.ini'))).toBe('the game’s own ini');
        expect(existsSync(join(root, 'Pal/New'))).toBe(false);
        expect(existsSync(join(root, 'uemodhub.backup'))).toBe(false);
        expect(existsSync(join(root, RECORD_FILE))).toBe(false);
    });

    it('puts the game file back as well when the install fails after the patch', async () => {
        writeTree(root, { 'Pal/Content/Paks/Pal.pak': 'the game’s own pak' });
        withSpec(ue4ss({ 'Pal/Content/Paks/Pal.pak': PATCH_URL, 'Pal/later.lua': 'https://gone.example.com/x' }));
        await expect(install()).rejects.toMatchObject({ code: 'NETWORK' });
        expect(text(join(root, 'Pal/Content/Paks/Pal.pak'))).toBe('the game’s own pak');
        expect(existsSync(join(root, 'uemodhub.backup'))).toBe(false);
    });
});

describe('a record in the game folder that was written by something else', () => {
    const outside = (name: string) => join(temp.dir, name);
    const placed = (files: string[], backups: { path: string; backup: string }[] = []) => ({ files, dirs: ['..', '../outside-dir', 'Pal/Binaries/Win64/Mods'], installedVersion: 'v1', installedFrom: 'github', installedAt: '2026-01-01T00:00:00.000Z', backups });

    it('never makes an uninstall delete, move or restore anything outside the game folder or among the app’s own files', async () => {
        writeTree(temp.dir, { 'outside.txt': 'keep', 'secret.txt': 'secret', 'outside-dir/x.txt': 'keep' });
        mkdirSync(outside('empty-dir'));
        writeTree(root, {
            [MANIFEST_FILE]: '{"mods":"mine"}',
            [MOD_JOURNAL_FILE]: '{}',
            'uemodhub-backups/nexus-1/Pal/a.pak': 'a mod’s saved original',
            'uemodhub.backup/ue4ss/x.dll': 'saved',
            'uemodhub.backup/ue4ss/y.dll': 'saved y',
            'Pal/Binaries/Win64/dwmapi.dll': 'proxy',
            'Pal/Binaries/Win64/UE4SS.dll': 'core',
            'Pal/own.txt': 'the loader’s',
        });
        const hostile = [
            '../outside.txt',
            '..\\outside.txt',
            'Pal/../../outside.txt',
            outside('outside.txt'),
            '/outside.txt',
            MANIFEST_FILE,
            'UEMODHUB.JSON.',
            MOD_JOURNAL_FILE,
            'uemodhub-backups/nexus-1/Pal/a.pak',
            '',
        ];
        const tampered = {
            format: 'uemodhub.modloader',
            version: 2,
            loaders: {
                ue4ss: placed(
                    [...hostile, 'Pal/Binaries/Win64/dwmapi.dll', 'Pal/Binaries/Win64/UE4SS.dll'],
                    [
                        // A "saved copy" outside the backup folder would be moved into the game: any file the user can read.
                        { path: 'Pal/stolen.txt', backup: '../secret.txt' },
                        { path: 'Pal/stolen2.txt', backup: outside('secret.txt') },
                        { path: 'Pal/stolen3.txt', backup: MANIFEST_FILE },
                        // A target outside the game folder, or one of the app's files, would be written from the backup folder.
                        { path: '../planted.txt', backup: 'uemodhub.backup/ue4ss/x.dll' },
                        { path: MOD_JOURNAL_FILE, backup: 'uemodhub.backup/ue4ss/x.dll' },
                        { path: 'uemodhub.backup/../../planted2.txt', backup: 'uemodhub.backup/ue4ss/x.dll' },
                        // A real one is still restored.
                        { path: 'Pal/restored.dll', backup: 'uemodhub.backup/ue4ss/y.dll' },
                    ],
                ),
            },
            appMods: { files: [...hostile, 'Pal/own.txt'], dirs: ['../empty-dir'] },
            parts: { ue4ss: { extra: placed(hostile) } },
        };
        writeFileSync(join(root, RECORD_FILE), JSON.stringify(tampered));

        // Read: none of those paths is handed to any caller.
        const read = (await readRecord(root))!;
        expect(read.loaders.ue4ss).toMatchObject({ files: ['Pal/Binaries/Win64/dwmapi.dll', 'Pal/Binaries/Win64/UE4SS.dll'], dirs: ['Pal/Binaries/Win64/Mods'], backups: [{ path: 'Pal/restored.dll', backup: 'uemodhub.backup/ue4ss/y.dll' }] });
        expect(read.appMods).toEqual({ files: ['Pal/own.txt'], dirs: [] });
        expect(read.parts?.ue4ss?.['extra']).toMatchObject({ files: [], dirs: ['Pal/Binaries/Win64/Mods'], backups: [] });

        await manager.uninstall(game.id, 'ue4ss');
        expect(text(outside('outside.txt'))).toBe('keep');
        expect(text(outside('secret.txt'))).toBe('secret');
        expect(text(outside('outside-dir/x.txt'))).toBe('keep');
        expect(existsSync(outside('empty-dir'))).toBe(true);
        expect(existsSync(outside('planted.txt'))).toBe(false);
        expect(existsSync(outside('planted2.txt'))).toBe(false);
        expect(text(join(root, MANIFEST_FILE))).toBe('{"mods":"mine"}');
        expect(text(join(root, MOD_JOURNAL_FILE))).toBe('{}');
        expect(text(join(root, 'uemodhub-backups/nexus-1/Pal/a.pak'))).toBe('a mod’s saved original');
        expect(existsSync(join(root, 'Pal/stolen.txt'))).toBe(false);
        expect(existsSync(join(root, 'Pal/stolen2.txt'))).toBe(false);
        expect(existsSync(join(root, 'Pal/stolen3.txt'))).toBe(false);
        // What the record rightly names is removed and restored as always.
        expect(existsSync(bin('dwmapi.dll'))).toBe(false);
        expect(existsSync(join(root, 'Pal/own.txt'))).toBe(false);
        expect(text(join(root, 'Pal/restored.dll'))).toBe('saved y');
    });

    it('treats a record that is not the shape the app writes as no record', async () => {
        for (const content of ['[]', '{"format":"uemodhub.modloader","version":2,"loaders":{"ue4ss":{"files":"Pal/x"}},"appMods":null}', '{"format":"other","version":2,"loaders":{},"appMods":null}', 'not json']) {
            writeFileSync(join(root, RECORD_FILE), content);
            expect(await readRecord(root)).toBeNull();
        }
    });

    it('tells a path it may act on from one it may not', () => {
        for (const rel of ['Pal/x.dll', 'Pal\\x.dll', 'a..b/c', '.hidden/x']) expect(isRecordedPath(root, rel), rel).toBe(true);
        for (const rel of ['', '..', '../x', 'Pal/../../x', 'C:\\x', 'c:x', '/x', '\\x', '\\\\server\\share\\x', 'uemodhub.json', 'uemodhub.backup/x', 'UEModHub.Modloader.JSON ', 'a\u0000b']) {
            expect(isRecordedPath(root, rel), JSON.stringify(rel)).toBe(false);
        }
        for (const rel of ['uemodhub.backup/ue4ss/x.dll', 'UEMODHUB.BACKUP\\dna\\x.dll']) expect(isBackupPath(root, rel), rel).toBe(true);
        for (const rel of ['uemodhub.backup', 'uemodhub.backup/../x', '../uemodhub.backup/x', 'Pal/x.dll', 'uemodhub-backups/x', 'uemodhub.json', join(root, 'uemodhub.backup', 'x'), '']) {
            expect(isBackupPath(root, rel), JSON.stringify(rel)).toBe(false);
        }
    });
});

describe("the player's UE4SS settings and mod list", () => {
    const EDITED_INI = '[General]\nbUseUObjectArrayCache = true\nMine = 1\n';

    it('are kept when the app takes over a UE4SS they installed by hand', async () => {
        writeTree(bin(), { 'dwmapi.dll': 'manual', 'UE4SS.dll': 'manual', 'UE4SS-settings.ini': EDITED_INI, 'Mods/mods.txt': 'MyMod : 1\n', 'Mods/mods.json': '[{"mod_name":"MyMod"}]' });
        expect((await manager.status(game))[0]).toMatchObject({ state: 'installed', external: true });
        await install();
        expect(text(bin('UE4SS.dll'))).toBe('core');
        const ini = text(bin('UE4SS-settings.ini'));
        expect(ini).toContain('Mine = 1');
        // The config's own setting is still applied on top.
        expect(ini).toContain('bUseUObjectArrayCache = false');
        expect(text(bin('Mods/mods.txt'))).toBe('MyMod : 1\n');
        expect(text(bin('Mods/mods.json'))).toBe('[{"mod_name":"MyMod"}]');
        expect(jobLogs()).toMatch(/Kept your (?=.*UE4SS-settings\.ini)(?=.*Mods\/mods\.txt)(?=.*Mods\/mods\.json)/);
        expect((await manager.status(game))[0]).toMatchObject({ state: 'installed', external: false });
    });

    it('are kept in the ue4ss folder too when they moved there by hand and the app’s record is of the older layout', async () => {
        await install();
        writeFileSync(bin('UE4SS-settings.ini'), '[General]\nbUseUObjectArrayCache = false\nOlder = 1\n');
        writeFileSync(bin('Mods/mods.txt'), 'OldMod : 1\n');
        // By hand: UE4SS 3.1 in its own folder, set up anew. The app's record still says "beside the exe".
        writeTree(bin('ue4ss'), { 'UE4SS.dll': 'manual 3.1', 'UE4SS-settings.ini': '[General]\nbUseUObjectArrayCache = true\nNewer = 1\n', 'Mods/mods.txt': 'NewMod : 1\n', 'Mods/mods.json': '[{"mod_name":"NewMod"}]' });
        fake.archives.set(cache(), NESTED_ZIP);
        await install();
        const ini = text(bin('ue4ss/UE4SS-settings.ini'));
        expect(ini).toContain('Newer = 1');
        expect(ini).not.toContain('Older = 1');
        expect(ini).toContain('bUseUObjectArrayCache = false');
        expect(text(bin('ue4ss/Mods/mods.txt'))).toBe('NewMod : 1\n');
        expect(text(bin('ue4ss/Mods/mods.json'))).toBe('[{"mod_name":"NewMod"}]');
        expect(text(bin('ue4ss/UE4SS.dll'))).toBe('core 3.1');
        expect(jobLogs()).toContain('was not copied over it');
        // The older ones were edited, so they are not deleted either: nothing of the player's is lost.
        expect(text(bin('UE4SS-settings.ini'))).toContain('Older = 1');
        expect(text(bin('Mods/mods.txt'))).toBe('OldMod : 1\n');
    });

    it('get the config’s settings in the layout being installed, when an update goes from the ue4ss folder back to beside the exe', async () => {
        fake.archives.set(cache(), NESTED_ZIP);
        await install();
        // Switched back on by the player, in the only settings file there is.
        writeFileSync(bin('ue4ss/UE4SS-settings.ini'), EDITED_INI);
        fake.archives.set(cache(), FLAT_ZIP);
        await install();
        expect(existsSync(bin('ue4ss'))).toBe(false);
        const ini = text(bin('UE4SS-settings.ini'));
        // Their file, carried over, with the config's setting written into it (not into the one being removed).
        expect(ini).toContain('Mine = 1');
        expect(ini).toContain('bUseUObjectArrayCache = false');
        expect(jobLogs()).not.toContain('UE4SS-settings.ini not found');
    });

    it('are exactly as they were when an install fails after the config’s settings were written', async () => {
        await install();
        writeFileSync(bin('UE4SS-settings.ini'), EDITED_INI);
        vi.spyOn(recordFile, 'writeRecord').mockRejectedValueOnce(new Error('disk full'));
        await expect(install()).rejects.toThrow('disk full');
        expect(text(bin('UE4SS-settings.ini'))).toBe(EDITED_INI);
        expect(text(bin('UE4SS.dll'))).toBe('core');
        // And a takeover that fails leaves a hand-made file as it was, too.
        vi.restoreAllMocks();
        await manager.uninstall(game.id, 'ue4ss');
        writeTree(bin(), { 'UE4SS.dll': 'manual', 'UE4SS-settings.ini': EDITED_INI });
        vi.spyOn(recordFile, 'writeRecord').mockRejectedValueOnce(new Error('disk full'));
        await expect(install()).rejects.toThrow('disk full');
        expect(text(bin('UE4SS-settings.ini'))).toBe(EDITED_INI);
        expect(text(bin('UE4SS.dll'))).toBe('manual');
    });
});
