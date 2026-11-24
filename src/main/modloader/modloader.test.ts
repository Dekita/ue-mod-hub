import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GAME_CATALOG } from '../games/testing/builtin-catalog';
import type { GameDefinition, ModloaderSpec, Variant } from '@shared/types';
import type { NexusService, ResolvedGame } from '../core';
import { createFakeCore, makeTempDir, writeTree } from '../games/testing/fake-core';
import type { FakeCore } from '../games/testing/fake-core';
import { createModloaderManager } from './service';
import type { ModloaderManager } from './service';
import { RECORD_FILE } from './record';
import { nexusState, release, resolvedGame } from './testing';

let temp: { dir: string; cleanup: () => void };
let fake: FakeCore;
let manager: ModloaderManager;
let game: ResolvedGame;
let root: string;

const def = (key: string): GameDefinition => GAME_CATALOG.find((g) => g.key === key)!;
const ue4ssOf = (definition: GameDefinition, variant: Variant): ModloaderSpec => definition.variants[variant]!.modloaders.find((s) => s.kind === 'ue4ss')!;

const STABLE_API = 'https://api.github.com/repos/UE4SS-RE/RE-UE4SS/releases/tags/v3.0.1';
const STABLE_ASSET = 'https://github.com/o/r/releases/download/v3.0.1/UE4SS_v3.0.1.zip';
const STABLE_ZIP = {
    'dwmapi.dll': 'proxy',
    'UE4SS.dll': 'core',
    'UE4SS-settings.ini': '[General]\nbUseUObjectArrayCache = true\n\n[Debug]\nbUseUObjectArrayCache = keep\n',
    'Mods/mods.txt': 'BPModLoaderMod : 1\n',
    'Mods/BPModLoaderMod/Scripts/main.lua': 'original',
};
const PATCH_URL = Object.values(ue4ssOf(def('palworld'), 'server').patches)[0]!;
const stableCache = () => join(fake.settings.cacheDir, 'modloader', 'ue4ss', 'github-v3.0.1-UE4SS_v3.0.1.zip');

beforeEach(async () => {
    temp = makeTempDir('modloader');
    fake = createFakeCore(temp.dir);
    root = join(temp.dir, 'PalServer');
    writeTree(root, { 'PalServer.exe': '', 'Pal/Binaries/Win64/PalServer-Win64-Shipping-Cmd.exe': 'game', 'Pal/Content/Paks/Pal.pak': '' });
    game = await resolvedGame(def('palworld'), 'server', 'steam', root);
    fake.core.games = {
        resolve: async () => game,
        refresh: async () => undefined,
        list: async () => [],
        catalog: () => [...GAME_CATALOG],
        findByNexusSlug: async () => null,
        launch: async () => undefined,
    };
    fake.core.nexus = { state: () => nexusState(false), pendingNxm: () => [], takeNxmToken: () => null } as unknown as NexusService;
    manager = createModloaderManager(fake.core);
    fake.core.modloader = manager;
    fake.remote.set(STABLE_API, release('v3.0.1', 'zDEV-UE4SS_v3.0.1.zip', 'UE4SS_v3.0.1.zip'));
    fake.remote.set(STABLE_ASSET, 'zip-bytes');
    fake.archives.set(stableCache(), STABLE_ZIP);
    fake.remote.set(PATCH_URL, 'patched');
});
afterEach(() => temp.cleanup());

const bin = (...parts: string[]) => join(root, 'Pal', 'Binaries', 'Win64', ...parts);
const ue4ssStatus = async () => (await manager.status(game)).find((s) => s.kind === 'ue4ss');

describe('UE4SS install/uninstall', () => {
    it('installs the pinned GitHub release with settings and patches, records it, and uninstalls exactly that', async () => {
        expect(await manager.status(game)).toEqual([
            { kind: 'ue4ss', state: 'notInstalled', required: true, installedVersion: null, installedFrom: null, external: false, needsNexusLink: false, nexusUrl: null },
        ]);
        const { done } = await manager.install(game.id, 'ue4ss');
        await done;

        expect(fake.downloadedUrls).toContain(STABLE_ASSET);
        expect(readFileSync(bin('dwmapi.dll'), 'utf8')).toBe('proxy');
        expect(readFileSync(bin('Mods/BPModLoaderMod/Scripts/main.lua'), 'utf8')).toBe('patched');
        const ini = readFileSync(bin('UE4SS-settings.ini'), 'utf8');
        expect(ini).toContain('[General]\nbUseUObjectArrayCache = false');
        expect(ini).toContain('[Debug]\nbUseUObjectArrayCache = keep');

        const record = JSON.parse(readFileSync(join(root, RECORD_FILE), 'utf8'));
        expect(record).toMatchObject({ format: 'uemodhub.modloader', version: 2, appMods: null });
        expect(record.loaders.ue4ss.files).toContain('Pal/Binaries/Win64/dwmapi.dll');
        expect(record.loaders.ue4ss.dirs).toContain('Pal/Binaries/Win64/Mods/BPModLoaderMod');
        expect(record.loaders.ue4ss.dirs).not.toContain('Pal/Binaries/Win64');
        expect(await ue4ssStatus()).toMatchObject({ state: 'installed', required: true, installedVersion: 'v3.0.1', installedFrom: 'github', external: false });
        expect(fake.core.jobs.list()[0]).toMatchObject({ kind: 'modloader', state: 'done' });

        // A user file inside a folder UE4SS created survives, and keeps its folder.
        writeTree(bin('Mods'), { 'MyMod/main.lua': 'mine' });
        await manager.uninstall(game.id, 'ue4ss');
        expect(existsSync(bin('dwmapi.dll'))).toBe(false);
        expect(existsSync(bin('Mods/BPModLoaderMod'))).toBe(false);
        expect(readFileSync(bin('Mods/MyMod/main.lua'), 'utf8')).toBe('mine');
        expect(readFileSync(bin('PalServer-Win64-Shipping-Cmd.exe'), 'utf8')).toBe('game');
        expect(existsSync(join(root, RECORD_FILE))).toBe(false);
        expect(await ue4ssStatus()).toMatchObject({ state: 'notInstalled' });
    });

    it('rolls back everything it placed when a step fails, restoring overwritten files', async () => {
        writeTree(bin(), { 'Mods/mods.txt': 'user list' });
        fake.remote.delete(PATCH_URL);
        const { done } = await manager.install(game.id, 'ue4ss');
        await expect(done).rejects.toMatchObject({ code: 'NETWORK' });
        expect(existsSync(bin('dwmapi.dll'))).toBe(false);
        expect(existsSync(bin('Mods/BPModLoaderMod'))).toBe(false);
        expect(readFileSync(bin('Mods/mods.txt'), 'utf8')).toBe('user list');
        expect(existsSync(join(root, RECORD_FILE))).toBe(false);
        expect(fake.core.jobs.list()[0]?.state).toBe('failed');
    });

    it('drops a damaged cached archive so the next attempt downloads again', async () => {
        fake.archives.clear();
        const { done } = await manager.install(game.id, 'ue4ss');
        await expect(done).rejects.toMatchObject({ code: 'ARCHIVE_INVALID' });
        expect(existsSync(stableCache())).toBe(false);
    });

    it('reinstalls over its own install, reuses the cached archive and removes files the new version dropped', async () => {
        await (await manager.install(game.id, 'ue4ss')).done;
        const next: Record<string, string> = { ...STABLE_ZIP };
        delete next['UE4SS.dll'];
        fake.archives.set(stableCache(), next);
        await (await manager.install(game.id, 'ue4ss')).done;
        expect(fake.downloadedUrls.filter((u) => u.endsWith('.zip'))).toHaveLength(1);
        expect(readFileSync(bin('dwmapi.dll'), 'utf8')).toBe('proxy');
        expect(existsSync(bin('UE4SS.dll'))).toBe(false);
        const record = JSON.parse(readFileSync(join(root, RECORD_FILE), 'utf8'));
        expect(record.loaders.ue4ss.files).not.toContain('Pal/Binaries/Win64/UE4SS.dll');
        expect(record.loaders.ue4ss.dirs).toContain('Pal/Binaries/Win64/Mods/BPModLoaderMod');
        await manager.uninstall(game.id, 'ue4ss');
        expect(existsSync(bin('Mods'))).toBe(false);
    });

    it('installs the experimental release (version from the file name) and honours stripArchiveRoot', async () => {
        const mgsRoot = join(temp.dir, 'MGS');
        writeTree(mgsRoot, { 'MGSDelta.exe': '' });
        const spec = { ...ue4ssOf(def('mgs-delta'), 'game'), stripArchiveRoot: true };
        game = await resolvedGame(def('mgs-delta'), 'game', 'steam', mgsRoot, [spec]);
        fake.remote.set(
            'https://api.github.com/repos/UE4SS-RE/RE-UE4SS/releases/tags/experimental-latest',
            release('experimental-latest', 'zCustomGameConfigs.zip', 'UE4SS_v3.0.1-500-gabc.zip'),
        );
        fake.remote.set('https://github.com/o/r/releases/download/experimental-latest/UE4SS_v3.0.1-500-gabc.zip', 'zip');
        fake.archives.set(join(fake.settings.cacheDir, 'modloader', 'ue4ss', 'github-experimental-latest-UE4SS_v3.0.1-500-gabc.zip'), {
            'UE4SS/dwmapi.dll': 'proxy',
            'UE4SS/ue4ss/UE4SS-settings.ini': '[General]\n',
            'UE4SS/ue4ss/UE4SS.dll': 'core',
        });
        fake.remote.set(Object.values(spec.patches)[0]!, 'sig');
        await (await manager.install(game.id, 'ue4ss')).done;
        const binaries = join(mgsRoot, 'MGSDelta', 'Binaries', 'Win64');
        expect(existsSync(join(binaries, 'dwmapi.dll'))).toBe(true);
        expect(readFileSync(join(binaries, 'ue4ss', 'UE4SS_Signatures', 'GUObjectArray.lua'), 'utf8')).toBe('sig');
        expect(await ue4ssStatus()).toMatchObject({ state: 'installed', installedFrom: 'github', installedVersion: 'v3.0.1-500-gabc' });
    });

    it('refuses non-https url sources and games without the loader', async () => {
        const spec = ue4ssOf(def('palworld'), 'server');
        game = { ...game, modloaderSpecs: [{ ...spec, sources: [{ type: 'url', url: 'http://example.com/UE4SS.zip' }] }] };
        await expect((await manager.install(game.id, 'ue4ss')).done).rejects.toMatchObject({ code: 'FORBIDDEN' });
        await expect(manager.install(game.id, 'dna')).rejects.toMatchObject({ code: 'UNSUPPORTED' });
        await expect(manager.uninstall(game.id, 'dna')).rejects.toMatchObject({ code: 'UNSUPPORTED' });
        game = { ...game, modloaderSpecs: [] };
        await expect(manager.install(game.id, 'ue4ss')).rejects.toMatchObject({ code: 'UNSUPPORTED' });
        await expect(manager.getSettings(game.id)).rejects.toMatchObject({ code: 'UNSUPPORTED' });
        expect(await manager.status(game)).toEqual([]);
    });

    it('refuses patch targets outside the game folder', async () => {
        game = { ...game, modloaderSpecs: [{ ...ue4ssOf(def('palworld'), 'server'), patches: { '../evil.txt': PATCH_URL } }] };
        await expect((await manager.install(game.id, 'ue4ss')).done).rejects.toMatchObject({ code: 'ARCHIVE_UNSAFE' });
        expect(existsSync(join(temp.dir, 'evil.txt'))).toBe(false);
        expect(existsSync(bin('dwmapi.dll'))).toBe(false);
    });

    it('reports a loader it did not install as external and will not uninstall it', async () => {
        writeTree(bin(), { 'dwmapi.dll': 'manual' });
        expect(await ue4ssStatus()).toMatchObject({ state: 'installed', external: true, installedVersion: null });
        await expect(manager.uninstall(game.id, 'ue4ss')).rejects.toMatchObject({ code: 'UNSUPPORTED' });
        expect(existsSync(bin('dwmapi.dll'))).toBe(true);
    });

    it('honours the previous app record, only inside the game root', async () => {
        const outside = join(temp.dir, 'outside.txt');
        writeFileSync(outside, 'keep');
        writeTree(bin(), { 'dwmapi.dll': 'x', 'Mods/BPModLoaderMod/Scripts/main.lua': 'x' });
        writeFileSync(
            join(root, 'palhub.config.json'),
            JSON.stringify({
                mods: { 123: { name: 'kept' } },
                ue4ss: { file: 'UE4SS_v3.0.1.zip', entries: [bin('dwmapi.dll'), bin('Mods', 'BPModLoaderMod', 'Scripts', 'main.lua'), bin('Mods', 'BPModLoaderMod') + '\\', outside, bin('gone.dll')] },
            }),
        );
        expect(await ue4ssStatus()).toMatchObject({ state: 'installed', external: false, installedVersion: 'v3.0.1' });
        await manager.uninstall(game.id, 'ue4ss');
        expect(existsSync(bin('dwmapi.dll'))).toBe(false);
        expect(existsSync(bin('Mods'))).toBe(false);
        expect(readFileSync(outside, 'utf8')).toBe('keep');
        expect(JSON.parse(readFileSync(join(root, 'palhub.config.json'), 'utf8'))).toEqual({ mods: { 123: { name: 'kept' } } });
        expect(await ue4ssStatus()).toMatchObject({ state: 'notInstalled' });
    });

    it('migrates the single-loader record of the previous version on the next change', async () => {
        writeTree(bin(), { 'dwmapi.dll': 'x', 'Mods/Old/old.lua': 'x' });
        writeFileSync(
            join(root, RECORD_FILE),
            JSON.stringify({
                format: 'uemodhub.modloader',
                version: 1,
                loader: { kind: 'ue4ss', channel: 'custom', installedVersion: 'v3.1.0-6', installedAt: '2025-01-01T00:00:00.000Z', files: ['Pal/Binaries/Win64/dwmapi.dll', 'Pal/Binaries/Win64/Mods/Old/old.lua'], dirs: ['Pal/Binaries/Win64/Mods/Old'] },
                appMods: { files: ['Pal/Content/Paks/LogicMods/DekPalHUB_P.pak'], dirs: [] },
            }),
        );
        expect(await ue4ssStatus()).toMatchObject({ state: 'installed', installedVersion: 'v3.1.0-6', installedFrom: 'url', external: false });
        await (await manager.install(game.id, 'ue4ss')).done;
        const record = JSON.parse(readFileSync(join(root, RECORD_FILE), 'utf8'));
        expect(record.version).toBe(2);
        expect(record.loader).toBeUndefined();
        expect(record.appMods).toEqual({ files: ['Pal/Content/Paks/LogicMods/DekPalHUB_P.pak'], dirs: [] });
        expect(record.loaders.ue4ss).toMatchObject({ installedVersion: 'v3.0.1', installedFrom: 'github', backups: [] });
        // The old version's own file is gone (the new one does not ship it), and so is its folder.
        expect(existsSync(bin('Mods/Old'))).toBe(false);
    });

    it('copies bundled app mods, records them, keeps them over a reinstall and removes them with UE4SS', async () => {
        writeTree(join(fake.core.paths.resourcesDir, 'app-mods', 'palserver'), {
            'Pal/Content/Paks/LogicMods/DekPalHUB_P.pak': 'pak',
            'Pal/Binaries/Win64/Mods/DekPalHUB/enabled.txt': '',
        });
        await (await manager.install(game.id, 'ue4ss')).done;
        expect(await manager.installAppMods(game)).toBe(2);
        expect(readFileSync(join(root, 'Pal/Content/Paks/LogicMods/DekPalHUB_P.pak'), 'utf8')).toBe('pak');
        const record = JSON.parse(readFileSync(join(root, RECORD_FILE), 'utf8'));
        expect(record.appMods.files).toContain('Pal/Content/Paks/LogicMods/DekPalHUB_P.pak');
        await (await manager.install(game.id, 'ue4ss')).done;
        expect(existsSync(join(root, 'Pal/Content/Paks/LogicMods/DekPalHUB_P.pak'))).toBe(true);
        await manager.uninstall(game.id, 'ue4ss');
        expect(existsSync(join(root, 'Pal/Content/Paks/LogicMods'))).toBe(false);
        expect(existsSync(join(root, 'Pal/Content/Paks/Pal.pak'))).toBe(true);
    });

    it('reads and updates UE4SS settings section-aware', async () => {
        await expect(manager.getSettings(game.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
        await (await manager.install(game.id, 'ue4ss')).done;
        game = await resolvedGame(def('palworld'), 'server', 'steam', root);
        expect((await manager.getSettings(game.id))['General']).toEqual({ bUseUObjectArrayCache: 'false' });
        const next = await manager.setSettings(game.id, { 'Debug.ConsoleEnabled': 1 });
        expect(next['Debug']).toEqual({ bUseUObjectArrayCache: 'keep', ConsoleEnabled: '1' });
    });

    it('allows one loader operation per game at a time', async () => {
        const first = await manager.install(game.id, 'ue4ss');
        await expect(manager.install(game.id, 'ue4ss')).rejects.toMatchObject({ code: 'BUSY' });
        await first.done;
    });
});
