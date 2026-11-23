import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GAME_CATALOG } from '../games/testing/builtin-catalog';
import type { GameDefinition, ModloaderSpec, Platform, Variant } from '@shared/types';
import type { ResolvedGame } from '../core';
import { buildGamePaths, targetFor } from '../games/validate';
import { createFakeCore, makeTempDir, writeTree } from '../games/testing/fake-core';
import type { FakeCore } from '../games/testing/fake-core';
import { createModloaderManager } from './service';
import type { ModloaderManager } from './service';
import { RECORD_FILE } from './record';
import { UE4SS_EXPERIMENTAL_API, UE4SS_RELEASES } from './source';

let temp: { dir: string; cleanup: () => void };
let fake: FakeCore;
let manager: ModloaderManager;
let game: ResolvedGame;
let root: string;

const def = (key: string): GameDefinition => GAME_CATALOG.find((g) => g.key === key)!;

async function resolvedGame(definition: GameDefinition, variant: Variant, platform: Platform, path: string, spec?: ModloaderSpec | null): Promise<ResolvedGame> {
    const target = targetFor(definition, variant, platform)!;
    return {
        id: `${definition.key}.${platform}.${variant}`,
        gameKey: definition.key,
        name: definition.name,
        nexusSlug: definition.nexusSlug,
        definition,
        target,
        platform,
        variant,
        modloaderSpec: spec === undefined ? (definition.variants[variant]?.modloader ?? null) : spec,
        paths: await buildGamePaths(path, platform, target),
    };
}

const STABLE_ZIP = {
    'dwmapi.dll': 'proxy',
    'UE4SS.dll': 'core',
    'UE4SS-settings.ini': '[General]\nbUseUObjectArrayCache = true\n\n[Debug]\nbUseUObjectArrayCache = keep\n',
    'Mods/mods.txt': 'BPModLoaderMod : 1\n',
    'Mods/BPModLoaderMod/Scripts/main.lua': 'original',
};
const PATCH_URL = Object.values(def('palworld').variants.server!.modloader!.patches)[0]!;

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
        findByNexusSlug: async () => null,
        launch: async () => undefined,
    };
    manager = createModloaderManager(fake.core);
    fake.core.modloader = manager;
    fake.remote.set(`${UE4SS_RELEASES}/download/v3.0.1/UE4SS_v3.0.1.zip`, 'zip-bytes');
    fake.archives.set(join(fake.settings.cacheDir, 'modloader', 'UE4SS_v3.0.1.zip'), STABLE_ZIP);
    fake.remote.set(PATCH_URL, 'patched');
});
afterEach(() => temp.cleanup());

const bin = (...parts: string[]) => join(root, 'Pal', 'Binaries', 'Win64', ...parts);

describe('modloader install/uninstall', () => {
    it('installs stable UE4SS with settings and patches, records it, and uninstalls exactly that', async () => {
        expect(await manager.status(game)).toMatchObject({ state: 'notInstalled', required: true, channel: 'stable' });
        const { done } = await manager.install(game.id);
        await done;

        expect(readFileSync(bin('dwmapi.dll'), 'utf8')).toBe('proxy');
        expect(readFileSync(bin('Mods/BPModLoaderMod/Scripts/main.lua'), 'utf8')).toBe('patched');
        const ini = readFileSync(bin('UE4SS-settings.ini'), 'utf8');
        expect(ini).toContain('[General]\nbUseUObjectArrayCache = false');
        expect(ini).toContain('[Debug]\nbUseUObjectArrayCache = keep');

        const record = JSON.parse(readFileSync(join(root, RECORD_FILE), 'utf8'));
        expect(record.loader.files).toContain('Pal/Binaries/Win64/dwmapi.dll');
        expect(record.loader.dirs).toContain('Pal/Binaries/Win64/Mods/BPModLoaderMod');
        expect(record.loader.dirs).not.toContain('Pal/Binaries/Win64');
        expect(await manager.status(game)).toEqual({ state: 'installed', required: true, channel: 'stable', installedVersion: 'v3.0.1', external: false });
        expect(fake.core.jobs.list()[0]).toMatchObject({ kind: 'modloader', state: 'done' });

        // A user file inside a folder UE4SS created survives, and keeps its folder.
        writeTree(bin('Mods'), { 'MyMod/main.lua': 'mine' });
        await manager.uninstall(game.id);
        expect(existsSync(bin('dwmapi.dll'))).toBe(false);
        expect(existsSync(bin('Mods/BPModLoaderMod'))).toBe(false);
        expect(readFileSync(bin('Mods/MyMod/main.lua'), 'utf8')).toBe('mine');
        expect(readFileSync(bin('PalServer-Win64-Shipping-Cmd.exe'), 'utf8')).toBe('game');
        expect(existsSync(join(root, RECORD_FILE))).toBe(false);
        expect(await manager.status(game)).toMatchObject({ state: 'notInstalled' });
    });

    it('rolls back everything it placed when a step fails, restoring overwritten files', async () => {
        writeTree(bin(), { 'Mods/mods.txt': 'user list' });
        fake.remote.delete(PATCH_URL);
        const { done } = await manager.install(game.id);
        await expect(done).rejects.toMatchObject({ code: 'NETWORK' });
        expect(existsSync(bin('dwmapi.dll'))).toBe(false);
        expect(existsSync(bin('Mods/BPModLoaderMod'))).toBe(false);
        expect(readFileSync(bin('Mods/mods.txt'), 'utf8')).toBe('user list');
        expect(existsSync(join(root, RECORD_FILE))).toBe(false);
        expect(fake.core.jobs.list()[0]?.state).toBe('failed');
    });

    it('drops a damaged cached archive so the next attempt downloads again', async () => {
        fake.archives.clear();
        const { done } = await manager.install(game.id);
        await expect(done).rejects.toMatchObject({ code: 'ARCHIVE_INVALID' });
        expect(existsSync(join(fake.settings.cacheDir, 'modloader', 'UE4SS_v3.0.1.zip'))).toBe(false);
    });

    it('reinstalls over its own install and reuses the cached archive', async () => {
        await (await manager.install(game.id)).done;
        await (await manager.install(game.id)).done;
        expect(fake.downloadedUrls.filter((u) => u.endsWith('.zip'))).toHaveLength(1);
        expect(readFileSync(bin('dwmapi.dll'), 'utf8')).toBe('proxy');
    });

    it('installs the experimental channel and honours stripArchiveRoot', async () => {
        const mgsRoot = join(temp.dir, 'MGS');
        writeTree(mgsRoot, { 'MGSDelta.exe': '' });
        game = await resolvedGame(def('mgs-delta'), 'game', 'steam', mgsRoot, { ...def('mgs-delta').variants.game!.modloader!, stripArchiveRoot: true });
        const assetUrl = 'https://github.com/UE4SS-RE/RE-UE4SS/releases/download/experimental-latest/UE4SS_v3.0.1-500-gabc.zip';
        fake.remote.set(
            UE4SS_EXPERIMENTAL_API,
            JSON.stringify({ tag_name: 'experimental-latest', assets: [{ name: 'zCustomGameConfigs.zip', browser_download_url: 'https://x/y.zip' }, { name: 'UE4SS_v3.0.1-500-gabc.zip', browser_download_url: assetUrl }] }),
        );
        fake.remote.set(assetUrl, 'zip');
        fake.archives.set(join(fake.settings.cacheDir, 'modloader', 'UE4SS_v3.0.1-500-gabc.zip'), {
            'UE4SS/dwmapi.dll': 'proxy',
            'UE4SS/ue4ss/UE4SS-settings.ini': '[General]\n',
            'UE4SS/ue4ss/UE4SS.dll': 'core',
        });
        fake.remote.set(Object.values(game.modloaderSpec!.patches)[0]!, 'sig');
        await (await manager.install(game.id)).done;
        const binaries = join(mgsRoot, 'MGSDelta', 'Binaries', 'Win64');
        expect(existsSync(join(binaries, 'dwmapi.dll'))).toBe(true);
        expect(readFileSync(join(binaries, 'ue4ss', 'UE4SS_Signatures', 'GUObjectArray.lua'), 'utf8')).toBe('sig');
        expect(await manager.status(game)).toMatchObject({ state: 'installed', channel: 'experimental', installedVersion: 'v3.0.1-500-gabc' });
    });

    it('refuses non-https custom downloads and games without a loader', async () => {
        game = { ...game, modloaderSpec: { ...game.modloaderSpec!, channel: 'custom', url: 'http://example.com/UE4SS.zip' } };
        await expect((await manager.install(game.id)).done).rejects.toMatchObject({ code: 'FORBIDDEN' });
        game = { ...game, modloaderSpec: null };
        await expect(manager.install(game.id)).rejects.toMatchObject({ code: 'UNSUPPORTED' });
        expect(await manager.status(game)).toMatchObject({ state: 'unsupported' });
    });

    it('refuses patch targets outside the game folder', async () => {
        game = { ...game, modloaderSpec: { ...game.modloaderSpec!, patches: { '../evil.txt': PATCH_URL } } };
        await expect((await manager.install(game.id)).done).rejects.toMatchObject({ code: 'ARCHIVE_UNSAFE' });
        expect(existsSync(join(temp.dir, 'evil.txt'))).toBe(false);
        expect(existsSync(bin('dwmapi.dll'))).toBe(false);
    });

    it('reports a loader it did not install as external and will not uninstall it', async () => {
        writeTree(bin(), { 'dwmapi.dll': 'manual' });
        expect(await manager.status(game)).toMatchObject({ state: 'installed', external: true, installedVersion: null });
        await expect(manager.uninstall(game.id)).rejects.toMatchObject({ code: 'UNSUPPORTED' });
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
        expect(await manager.status(game)).toMatchObject({ state: 'installed', external: false, installedVersion: 'v3.0.1' });
        await manager.uninstall(game.id);
        expect(existsSync(bin('dwmapi.dll'))).toBe(false);
        expect(existsSync(bin('Mods'))).toBe(false);
        expect(readFileSync(outside, 'utf8')).toBe('keep');
        expect(JSON.parse(readFileSync(join(root, 'palhub.config.json'), 'utf8'))).toEqual({ mods: { 123: { name: 'kept' } } });
        expect(await manager.status(game)).toMatchObject({ state: 'notInstalled' });
    });

    it('copies bundled app mods, records them, and removes them with the loader', async () => {
        writeTree(join(fake.core.paths.resourcesDir, 'app-mods', 'palserver'), {
            'Pal/Content/Paks/LogicMods/DekPalHUB_P.pak': 'pak',
            'Pal/Binaries/Win64/Mods/DekPalHUB/enabled.txt': '',
        });
        await (await manager.install(game.id)).done;
        expect(await manager.installAppMods(game)).toBe(2);
        expect(readFileSync(join(root, 'Pal/Content/Paks/LogicMods/DekPalHUB_P.pak'), 'utf8')).toBe('pak');
        const record = JSON.parse(readFileSync(join(root, RECORD_FILE), 'utf8'));
        expect(record.appMods.files).toContain('Pal/Content/Paks/LogicMods/DekPalHUB_P.pak');
        await manager.uninstall(game.id);
        expect(existsSync(join(root, 'Pal/Content/Paks/LogicMods'))).toBe(false);
        expect(existsSync(join(root, 'Pal/Content/Paks/Pal.pak'))).toBe(true);
    });

    it('reads and updates UE4SS settings section-aware', async () => {
        await expect(manager.getSettings(game.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
        await (await manager.install(game.id)).done;
        game = await resolvedGame(def('palworld'), 'server', 'steam', root);
        expect((await manager.getSettings(game.id))['General']).toEqual({ bUseUObjectArrayCache: 'false' });
        const next = await manager.setSettings(game.id, { 'Debug.ConsoleEnabled': 1 });
        expect(next['Debug']).toEqual({ bUseUObjectArrayCache: 'keep', ConsoleEnabled: '1' });
    });
});
