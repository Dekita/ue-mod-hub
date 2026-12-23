/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/modloader/modloader.test.ts
* 
* Tests for installing, updating and uninstalling mod loaders such as UE4SS.
* 
*/
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { GAME_CATALOG } from '../games/testing/builtin-catalog';
import type { GameDefinition, ModloaderSpec, Variant } from '@shared/types';
import type { NexusService, ResolvedGame } from '../core';
import { createFakeCore, makeTempDir, writeTree } from '../testing/fake-core';
import type { FakeCore } from '../testing/fake-core';
import { LOADER_MAX_BYTES } from './install';
import { createModloaderManager } from './service';
import type { ModloaderManager } from './service';
import { MODLOADER_RECORD_FILE as RECORD_FILE } from '../game-files/app-files';
import { nexusState, release, resolvedGame } from './testing/fixtures';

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
    fake.remote.set(STABLE_API, release('v3.0.1', 'zDEV-UE4SS_v3.0.1.zip', 'UE4SS_v3.0.1.zip'));
    fake.remote.set(STABLE_ASSET, 'zip-bytes');
    fake.archives.set(stableCache(), STABLE_ZIP);
    fake.remote.set(PATCH_URL, 'patched');
});
afterEach(() => temp.cleanup());

const bin = (...parts: string[]) => join(root, 'Pal', 'Binaries', 'Win64', ...parts);
const ue4ssStatus = async () => (await manager.status(game)).find((s) => s.kind === 'ue4ss');

describe('UE4SS install/uninstall', () => {
    it('checks the installed loader against what a reinstall would install, without downloading', async () => {
        expect(await manager.checkUpdates(game.id)).toEqual([]); // nothing installed by the app
        await (await manager.install(game.id, 'ue4ss')).done;
        const downloads = fake.downloadedUrls.length;
        // The config pins v3.0.1 and that is installed.
        expect(await manager.checkUpdates(game.id)).toEqual([
            { kind: 'ue4ss', part: null, name: 'UE4SS', installedVersion: 'v3.0.1', latestVersion: 'v3.0.1', state: 'pinned', needsNexusLink: false, nexusUrl: null, error: null },
        ]);
        // Following the latest release instead: a newer one is an update, an older one is not.
        // The spec is shared with the other tests (the built-in catalog): put its sources back afterwards.
        const spec = game.modloaderSpecs.find((s) => s.kind === 'ue4ss')!;
        const pinnedSources = spec.sources;
        onTestFinished(() => {
            spec.sources = pinnedSources;
        });
        spec.sources = [{ type: 'github', repo: 'UE4SS-RE/RE-UE4SS' }];
        const LATEST = 'https://api.github.com/repos/UE4SS-RE/RE-UE4SS/releases/latest';
        fake.remote.set(LATEST, release('v3.0.2', 'UE4SS_v3.0.2.zip'));
        expect((await manager.checkUpdates(game.id))[0]).toMatchObject({ state: 'update', latestVersion: 'v3.0.2' });
        fake.remote.set(LATEST, release('v2.5.2', 'UE4SS_v2.5.2.zip'));
        expect((await manager.checkUpdates(game.id))[0]).toMatchObject({ state: 'current', latestVersion: 'v2.5.2' });
        // A lookup that fails is reported, not thrown.
        fake.remote.delete(LATEST);
        expect((await manager.checkUpdates(game.id))[0]).toMatchObject({ state: 'unknown', latestVersion: null, error: expect.stringContaining('GitHub') });
        // Only API lookups: no release was downloaded.
        expect(fake.downloadedUrls.slice(downloads).every((url) => url.startsWith('https://api.github.com/'))).toBe(true);
    });

    it('installs UE4SS from a dropped archive, with the version from its name, without downloading the release', async () => {
        writeTree(join(temp.dir, 'Downloads'), { 'UE4SS_v3.0.2.zip': 'zip' });
        fake.archives.set(join(fake.settings.cacheDir, 'modloader', 'ue4ss', 'UE4SS_v3.0.2.zip'), STABLE_ZIP);
        const { done } = await manager.installFile(game.id, 'ue4ss', join(temp.dir, 'Downloads', 'UE4SS_v3.0.2.zip'));
        await done;
        expect(fake.downloadedUrls).not.toContain(STABLE_ASSET);
        expect(readFileSync(bin('dwmapi.dll'), 'utf8')).toBe('proxy');
        expect(await ue4ssStatus()).toMatchObject({ state: 'installed', installedVersion: 'v3.0.2', installedFrom: 'file' });
        expect(fake.core.jobs.list()[0]?.title).toBe('Install UE4SS from UE4SS_v3.0.2.zip for Palworld');
        await expect(manager.installFile(game.id, 'ue4ss', join(temp.dir, 'notes.txt'))).rejects.toMatchObject({ code: 'ARCHIVE_INVALID' });
        await expect(manager.installFile(game.id, 'ue4ss', join(temp.dir, 'missing.zip'))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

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

    it('records file hashes after settings are applied and keeps files the user changed on uninstall', async () => {
        await (await manager.install(game.id, 'ue4ss')).done;
        const record = JSON.parse(readFileSync(join(root, RECORD_FILE), 'utf8'));
        expect(Object.keys(record.loaders.ue4ss.sums).sort()).toEqual([...record.loaders.ue4ss.files].sort());
        // The settings tweak was applied after placement: an untouched ini is still the loader's.
        writeFileSync(bin('Mods/mods.txt'), 'MyMod : 1');
        await manager.uninstall(game.id, 'ue4ss');
        expect(existsSync(bin('UE4SS-settings.ini'))).toBe(false);
        expect(existsSync(bin('dwmapi.dll'))).toBe(false);
        expect(readFileSync(bin('Mods/mods.txt'), 'utf8')).toBe('MyMod : 1');
        expect(existsSync(join(root, RECORD_FILE))).toBe(false);
    });

    it('waits for the game lock the mods service shares before touching the game folder', async () => {
        let release!: () => void;
        const held = fake.core.gameLocks.run(game.id, () => new Promise<void>((resolve) => (release = resolve)));
        const { done } = await manager.install(game.id, 'ue4ss');
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(existsSync(bin('dwmapi.dll'))).toBe(false);
        release();
        await held;
        await done;
        expect(readFileSync(bin('dwmapi.dll'), 'utf8')).toBe('proxy');
    });

    it('installs as a step of another job: that job shows the progress, no job of its own, and a failure rolls back', async () => {
        const steps: (number | null)[] = [];
        const run = () =>
            fake.core.jobs.start({ kind: 'modlist', title: 'Apply collection: Co-op', gameId: game.id }, (job) =>
                manager.installWithin(game.id, 'ue4ss', { ...job, jobId: job.jobId, signal: job.signal, progress: (fraction, detail) => (steps.push(fraction), job.progress(fraction, detail)) }),
            );
        await run().done;
        expect(readFileSync(bin('dwmapi.dll'), 'utf8')).toBe('proxy');
        expect(await ue4ssStatus()).toMatchObject({ state: 'installed', installedVersion: 'v3.0.1' });
        expect(steps.at(-1)).toBe(1);
        expect(fake.core.jobs.list().map((job) => job.kind)).toEqual(['modlist']);
        // The game is free again afterwards, and a loader it does not offer is refused.
        await manager.uninstall(game.id, 'ue4ss');
        await expect(run().done).resolves.toBeUndefined();
        await expect(fake.core.jobs.start({ kind: 'modlist', title: 'x', gameId: game.id }, (job) => manager.installWithin(game.id, 'dna', job)).done).rejects.toMatchObject({ code: 'UNSUPPORTED' });

        await manager.uninstall(game.id, 'ue4ss');
        fake.remote.delete(PATCH_URL);
        await expect(run().done).rejects.toMatchObject({ code: 'NETWORK' });
        expect(existsSync(bin('dwmapi.dll'))).toBe(false);
        expect(existsSync(join(root, RECORD_FILE))).toBe(false);
    });

    it('refuses a step of another job while a loader install of the game is running', async () => {
        let release!: () => void;
        const held = fake.core.gameLocks.run(game.id, () => new Promise<void>((resolve) => (release = resolve)));
        const { done } = await manager.install(game.id, 'ue4ss');
        await expect(fake.core.jobs.start({ kind: 'modlist', title: 'x', gameId: game.id }, (job) => manager.installWithin(game.id, 'ue4ss', job)).done).rejects.toMatchObject({ code: 'BUSY' });
        release();
        await held;
        await done;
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

    it('keeps the edited UE4SS-settings.ini and mods.txt over a reinstall, and still applies the config settings', async () => {
        await (await manager.install(game.id, 'ue4ss')).done;
        writeFileSync(bin('UE4SS-settings.ini'), '[General]\nbUseUObjectArrayCache = true\n\n[Debug]\nConsoleEnabled = 1\n');
        writeFileSync(bin('Mods/mods.txt'), 'MyMod : 1\n');
        // The new release ships a different ini and mod list, and one more file.
        fake.archives.set(stableCache(), { ...STABLE_ZIP, 'UE4SS-settings.ini': '[General]\nNew = 1\n', 'Mods/mods.txt': 'Other : 1\n', 'extra.dll': 'new' });
        await (await manager.install(game.id, 'ue4ss')).done;
        const ini = readFileSync(bin('UE4SS-settings.ini'), 'utf8');
        expect(ini).toContain('[Debug]\nConsoleEnabled = 1');
        expect(ini).not.toContain('New = 1');
        // The config's own override is applied on top, as on a first install.
        expect(ini).toContain('[General]\nbUseUObjectArrayCache = false');
        expect(readFileSync(bin('Mods/mods.txt'), 'utf8')).toBe('MyMod : 1\n');
        expect(readFileSync(bin('extra.dll'), 'utf8')).toBe('new');
        // Still the loader's files: recorded, and removed with it.
        const record = JSON.parse(readFileSync(join(root, RECORD_FILE), 'utf8'));
        expect(record.loaders.ue4ss.files).toEqual(expect.arrayContaining(['Pal/Binaries/Win64/UE4SS-settings.ini', 'Pal/Binaries/Win64/Mods/mods.txt']));
        await manager.uninstall(game.id, 'ue4ss');
        expect(existsSync(bin('UE4SS-settings.ini'))).toBe(false);
        expect(existsSync(bin('Mods'))).toBe(false);
    });

    it('keeps the edited settings and mod list in the ue4ss folder layout too, also when the reinstall fails', async () => {
        const nested = {
            'dwmapi.dll': 'proxy',
            'ue4ss/UE4SS.dll': 'core',
            'ue4ss/UE4SS-settings.ini': '[General]\nbUseUObjectArrayCache = true\n',
            'ue4ss/Mods/mods.txt': 'BPModLoaderMod : 1\n',
            'ue4ss/Mods/mods.json': '[]',
        };
        fake.archives.set(stableCache(), nested);
        await (await manager.install(game.id, 'ue4ss')).done;
        game = await resolvedGame(def('palworld'), 'server', 'steam', root);
        writeFileSync(bin('ue4ss/UE4SS-settings.ini'), '[General]\nbUseUObjectArrayCache = true\n[Debug]\nGuiConsoleVisible = 1\n');
        writeFileSync(bin('ue4ss/Mods/mods.txt'), 'MyMod : 1\n');
        writeFileSync(bin('ue4ss/Mods/mods.json'), '[{"mod_name":"MyMod"}]');
        fake.archives.set(stableCache(), { ...nested, 'ue4ss/UE4SS-settings.ini': '[General]\nNew = 1\n', 'ue4ss/Mods/mods.txt': 'Other : 1\n' });
        await (await manager.install(game.id, 'ue4ss')).done;
        expect(readFileSync(bin('ue4ss/UE4SS-settings.ini'), 'utf8')).toContain('GuiConsoleVisible = 1');
        expect(readFileSync(bin('ue4ss/UE4SS-settings.ini'), 'utf8')).not.toContain('New = 1');
        expect(readFileSync(bin('ue4ss/Mods/mods.txt'), 'utf8')).toBe('MyMod : 1\n');
        expect(readFileSync(bin('ue4ss/Mods/mods.json'), 'utf8')).toBe('[{"mod_name":"MyMod"}]');

        // A reinstall that fails and rolls back leaves them alone as well.
        writeFileSync(bin('ue4ss/Mods/mods.txt'), 'MyMod : 0\n');
        fake.remote.delete(PATCH_URL);
        await expect((await manager.install(game.id, 'ue4ss')).done).rejects.toMatchObject({ code: 'NETWORK' });
        expect(readFileSync(bin('ue4ss/Mods/mods.txt'), 'utf8')).toBe('MyMod : 0\n');
        expect(readFileSync(bin('ue4ss/UE4SS-settings.ini'), 'utf8')).toContain('GuiConsoleVisible = 1');
    });

    it('places the release settings on a first install, over files the app did not install', async () => {
        writeTree(bin(), { 'UE4SS-settings.ini': '[General]\nManual = 1\n' });
        await (await manager.install(game.id, 'ue4ss')).done;
        expect(readFileSync(bin('UE4SS-settings.ini'), 'utf8')).not.toContain('Manual = 1');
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
        // Settings follow the files, not the config (a UE4SS installed by hand has them too): none here.
        await expect(manager.getSettings(game.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
        expect(await manager.status(game)).toEqual([]);
    });

    it('refuses patch targets outside the game folder', async () => {
        game = { ...game, modloaderSpecs: [{ ...ue4ssOf(def('palworld'), 'server'), patches: { '../evil.txt': PATCH_URL } }] };
        await expect((await manager.install(game.id, 'ue4ss')).done).rejects.toMatchObject({ code: 'ARCHIVE_UNSAFE' });
        expect(existsSync(join(temp.dir, 'evil.txt'))).toBe(false);
        expect(existsSync(bin('dwmapi.dll'))).toBe(false);
    });

    it('reports a loader it did not install as external and will not uninstall it', async () => {
        writeTree(bin(), { 'dwmapi.dll': 'manual', 'UE4SS.dll': 'manual' });
        expect(await ue4ssStatus()).toMatchObject({ state: 'installed', external: true, installedVersion: null });
        await expect(manager.uninstall(game.id, 'ue4ss')).rejects.toMatchObject({ code: 'UNSUPPORTED' });
        expect(existsSync(bin('dwmapi.dll'))).toBe(true);
    });

    it("does not take another tool's dwmapi.dll for UE4SS, saves it when UE4SS is installed over it and puts it back on uninstall", async () => {
        writeTree(bin(), { 'dwmapi.dll': 'other tool' });
        expect(await ue4ssStatus()).toMatchObject({ state: 'notInstalled', external: false });
        await expect(manager.uninstall(game.id, 'ue4ss')).rejects.toMatchObject({ code: 'NOT_FOUND' });
        expect(readFileSync(bin('dwmapi.dll'), 'utf8')).toBe('other tool');

        await (await manager.install(game.id, 'ue4ss')).done;
        expect(readFileSync(bin('dwmapi.dll'), 'utf8')).toBe('proxy');
        const record = JSON.parse(readFileSync(join(root, RECORD_FILE), 'utf8'));
        expect(record.loaders.ue4ss.backups).toEqual([{ path: 'Pal/Binaries/Win64/dwmapi.dll', backup: 'uemodhub.backup/ue4ss/Pal/Binaries/Win64/dwmapi.dll' }]);
        // A reinstall over the app's own proxy saves nothing more.
        await (await manager.install(game.id, 'ue4ss')).done;
        expect(JSON.parse(readFileSync(join(root, RECORD_FILE), 'utf8')).loaders.ue4ss.backups).toHaveLength(1);

        await manager.uninstall(game.id, 'ue4ss');
        expect(readFileSync(bin('dwmapi.dll'), 'utf8')).toBe('other tool');
        expect(existsSync(bin('UE4SS.dll'))).toBe(false);
        expect(existsSync(join(root, 'uemodhub.backup'))).toBe(false);
        expect(await ue4ssStatus()).toMatchObject({ state: 'notInstalled' });
    });

    it('still knows its own install when only the proxy is left of it, and removes that', async () => {
        await (await manager.install(game.id, 'ue4ss')).done;
        rmSync(bin('UE4SS.dll'));
        // Recorded by the app: its install, not an unknown proxy.
        expect(await ue4ssStatus()).toMatchObject({ state: 'installed', external: false, installedVersion: 'v3.0.1' });
        await manager.uninstall(game.id, 'ue4ss');
        expect(existsSync(bin('dwmapi.dll'))).toBe(false);
        expect(await ue4ssStatus()).toMatchObject({ state: 'notInstalled' });
    });

    describe('an update that changes the folder layout', () => {
        const NESTED_ZIP = {
            'dwmapi.dll': 'proxy 3.1',
            'ue4ss/UE4SS.dll': 'core 3.1',
            'ue4ss/UE4SS-settings.ini': '[General]\nbUseUObjectArrayCache = true\nNew = 1\n',
            'ue4ss/Mods/mods.txt': 'BPModLoaderMod : 1\nNewBuiltIn : 1\n',
            'ue4ss/Mods/BPModLoaderMod/Scripts/main.lua': 'original 3.1',
        };
        const MANIFEST = {
            format: 'uemodhub.manifest',
            version: 1,
            mods: [
                { key: 'nexus:7', name: 'App Mod', files: [{ path: 'Pal/Binaries/Win64/Mods/AppMod/Scripts/main.lua', size: 3, sha1: null }] },
                { key: 'nexus:8', name: 'Parked Mod', enabled: false, parked: true, files: [{ path: 'Pal/Binaries/Win64/Mods/ParkedMod/Scripts/main.lua', size: 3, sha1: null }] },
            ],
        };
        /** v3.0.1 beside the exe, with the player's settings, mod list, a mod of their own and one the app installed. */
        const installFlatWithUserFiles = async () => {
            // No config patch here: its path is the flat layout's, which a config for the new layout would not name.
            fake.remote.delete(PATCH_URL);
            const spec = game.modloaderSpecs.find((s) => s.kind === 'ue4ss')!;
            const patches = spec.patches;
            onTestFinished(() => {
                spec.patches = patches;
            });
            spec.patches = {};
            await (await manager.install(game.id, 'ue4ss')).done;
            writeFileSync(bin('UE4SS-settings.ini'), '[General]\nbUseUObjectArrayCache = false\n\n[Debug]\nConsoleEnabled = 1\n');
            writeFileSync(bin('Mods/mods.txt'), 'BPModLoaderMod : 1\nMyMod : 1\n');
            writeTree(bin('Mods'), { 'mods.json': '[{"mod_name":"MyMod"}]', 'MyMod/Scripts/main.lua': 'mine', 'MyMod/enabled.txt': '', 'AppMod/Scripts/main.lua': 'app' });
            writeFileSync(join(root, 'uemodhub.json'), JSON.stringify(MANIFEST));
        };

        it("takes the player's settings, mod list and own mods to the new folder, and leaves the app's mods to their record", async () => {
            await installFlatWithUserFiles();
            fake.archives.set(stableCache(), NESTED_ZIP);
            await (await manager.install(game.id, 'ue4ss')).done;

            // The settings and the mod list the player had are the ones the new UE4SS reads (with the config's override on top).
            const ini = readFileSync(bin('ue4ss/UE4SS-settings.ini'), 'utf8');
            expect(ini).toContain('[Debug]\nConsoleEnabled = 1');
            expect(ini).not.toContain('New = 1');
            expect(readFileSync(bin('ue4ss/Mods/mods.txt'), 'utf8')).toBe('BPModLoaderMod : 1\nMyMod : 1\n');
            expect(readFileSync(bin('ue4ss/Mods/mods.json'), 'utf8')).toBe('[{"mod_name":"MyMod"}]');
            // Their own mod moved, whole; the old copies of everything are gone.
            expect(readFileSync(bin('ue4ss/Mods/MyMod/Scripts/main.lua'), 'utf8')).toBe('mine');
            expect(existsSync(bin('ue4ss/Mods/MyMod/enabled.txt'))).toBe(true);
            expect(existsSync(bin('Mods/MyMod'))).toBe(false);
            expect(existsSync(bin('UE4SS-settings.ini'))).toBe(false);
            expect(existsSync(bin('Mods/mods.txt'))).toBe(false);
            expect(existsSync(bin('Mods/mods.json'))).toBe(false);
            expect(existsSync(bin('UE4SS.dll'))).toBe(false);
            expect(readFileSync(bin('ue4ss/UE4SS.dll'), 'utf8')).toBe('core 3.1');
            // The mod the app installed is still where its record says: the mods service moves it (mods/relocate.ts), and the user is told.
            expect(readFileSync(bin('Mods/AppMod/Scripts/main.lua'), 'utf8')).toBe('app');
            expect(existsSync(bin('ue4ss/Mods/AppMod'))).toBe(false);
            const notices = fake.core.jobs.list().flatMap((j) => j.notices);
            expect(notices.join(' ')).toContain('App Mod, Parked Mod');
            expect(notices.join(' ')).toContain('Pal/Binaries/Win64/ue4ss/Mods');
            expect(notices.join(' ')).toContain('are moved there once the update is done');
            expect(notices.join(' ')).not.toContain('will not load');

            // The game's paths follow the new layout.
            game = await resolvedGame(def('palworld'), 'server', 'steam', root);
            expect(game.paths.ue4ssMods).toBe(bin('ue4ss', 'Mods'));
            // The player's mod is still theirs: not recorded, so uninstalling UE4SS leaves it.
            const record = JSON.parse(readFileSync(join(root, RECORD_FILE), 'utf8'));
            expect(record.loaders.ue4ss.files).toContain('Pal/Binaries/Win64/ue4ss/UE4SS-settings.ini');
            expect(record.loaders.ue4ss.files.some((file: string) => file.includes('MyMod'))).toBe(false);
            await manager.uninstall(game.id, 'ue4ss');
            expect(readFileSync(bin('ue4ss/Mods/MyMod/Scripts/main.lua'), 'utf8')).toBe('mine');
            expect(existsSync(bin('ue4ss/UE4SS.dll'))).toBe(false);
        });

        it('puts every moved file back when the update fails', async () => {
            await installFlatWithUserFiles();
            fake.archives.set(stableCache(), NESTED_ZIP);
            const spec = game.modloaderSpecs.find((s) => s.kind === 'ue4ss')!;
            spec.patches = { 'Pal/Binaries/Win64/ue4ss/fix.lua': 'https://gone.example.com/fix.lua' };
            await expect((await manager.install(game.id, 'ue4ss')).done).rejects.toMatchObject({ code: 'NETWORK' });
            expect(readFileSync(bin('UE4SS-settings.ini'), 'utf8')).toContain('ConsoleEnabled = 1');
            expect(readFileSync(bin('Mods/mods.txt'), 'utf8')).toBe('BPModLoaderMod : 1\nMyMod : 1\n');
            expect(readFileSync(bin('Mods/mods.json'), 'utf8')).toBe('[{"mod_name":"MyMod"}]');
            expect(readFileSync(bin('Mods/MyMod/Scripts/main.lua'), 'utf8')).toBe('mine');
            expect(readFileSync(bin('UE4SS.dll'), 'utf8')).toBe('core');
            expect(existsSync(bin('ue4ss'))).toBe(false);
            expect(await ue4ssStatus()).toMatchObject({ state: 'installed', installedVersion: 'v3.0.1' });
        });

        it('works the other way too, from the ue4ss folder back to beside the exe', async () => {
            fake.remote.delete(PATCH_URL);
            const spec = game.modloaderSpecs.find((s) => s.kind === 'ue4ss')!;
            const patches = spec.patches;
            onTestFinished(() => {
                spec.patches = patches;
            });
            spec.patches = {};
            fake.archives.set(stableCache(), NESTED_ZIP);
            await (await manager.install(game.id, 'ue4ss')).done;
            writeFileSync(bin('ue4ss/UE4SS-settings.ini'), '[General]\nbUseUObjectArrayCache = false\n[Debug]\nGuiConsoleVisible = 1\n');
            writeTree(bin('ue4ss/Mods'), { 'MyMod/Scripts/main.lua': 'mine' });
            fake.archives.set(stableCache(), STABLE_ZIP);
            await (await manager.install(game.id, 'ue4ss')).done;
            expect(readFileSync(bin('UE4SS-settings.ini'), 'utf8')).toContain('GuiConsoleVisible = 1');
            expect(readFileSync(bin('Mods/MyMod/Scripts/main.lua'), 'utf8')).toBe('mine');
            // Nothing of the nested layout is left to be taken for the place UE4SS lives in.
            expect(existsSync(bin('ue4ss'))).toBe(false);
            game = await resolvedGame(def('palworld'), 'server', 'steam', root);
            expect(game.paths.ue4ssRoot).toBe(bin());
        });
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

    it('still finds the previous app record after it was renamed to palhub.config.json.imported', async () => {
        writeTree(bin(), { 'dwmapi.dll': 'x' });
        writeFileSync(join(root, 'palhub.config.json.imported'), JSON.stringify({ mods: {}, ue4ss: { file: 'UE4SS_v3.0.1.zip', entries: [bin('dwmapi.dll')] } }));
        expect(await ue4ssStatus()).toMatchObject({ state: 'installed', external: false, installedVersion: 'v3.0.1' });
        await manager.uninstall(game.id, 'ue4ss');
        expect(existsSync(bin('dwmapi.dll'))).toBe(false);
        expect(JSON.parse(readFileSync(join(root, 'palhub.config.json.imported'), 'utf8'))).toEqual({ mods: {} });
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

    it('keeps helper mods recorded by earlier versions over a reinstall and removes them with UE4SS', async () => {
        await (await manager.install(game.id, 'ue4ss')).done;
        writeTree(root, { 'Pal/Content/Paks/LogicMods/DekPalHUB_P.pak': 'pak' });
        const record = JSON.parse(readFileSync(join(root, RECORD_FILE), 'utf8'));
        record.appMods = { files: ['Pal/Content/Paks/LogicMods/DekPalHUB_P.pak'], dirs: ['Pal/Content/Paks/LogicMods'] };
        writeFileSync(join(root, RECORD_FILE), JSON.stringify(record));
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

describe('downloads a game config points at', () => {
    const DIRECT = 'https://files.example.com/dl/UE4SS.zip';
    const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
    const directCache = () => join(fake.settings.cacheDir, 'modloader', 'ue4ss', `url-${sha(DIRECT).slice(0, 10)}-UE4SS.zip`);
    const withSpec = (change: Partial<ModloaderSpec>, source: GameDefinition['source'] = 'user'): void => {
        game = { ...game, definition: { ...game.definition, source }, modloaderSpecs: [{ ...ue4ssOf(def('palworld'), 'server'), ...change }] };
    };

    beforeEach(() => {
        fake.remote.set(DIRECT, 'zip-bytes');
        fake.archives.set(directCache(), STABLE_ZIP);
    });

    it('refuses a url source whose download does not have the SHA-256 the config names, and installs the one that does', async () => {
        withSpec({ sources: [{ type: 'url', url: DIRECT, sha256: sha('zip-bytes') }] });
        fake.remote.set(DIRECT, 'something else');
        await expect((await manager.install(game.id, 'ue4ss')).done).rejects.toMatchObject({ code: 'ARCHIVE_INVALID', message: expect.stringContaining('SHA-256') });
        expect(existsSync(bin('dwmapi.dll'))).toBe(false);
        expect(existsSync(join(root, RECORD_FILE))).toBe(false);
        // The bad download is not kept for the next attempt.
        expect(existsSync(directCache())).toBe(false);

        fake.remote.set(DIRECT, 'zip-bytes');
        await (await manager.install(game.id, 'ue4ss')).done;
        expect(readFileSync(bin('dwmapi.dll'), 'utf8')).toBe('proxy');
        // An upper-case hash in the config is the same hash; the cached archive is checked again.
        withSpec({ sources: [{ type: 'url', url: DIRECT, sha256: sha('zip-bytes').toUpperCase() }] });
        await (await manager.install(game.id, 'ue4ss')).done;
        withSpec({ sources: [{ type: 'url', url: DIRECT, sha256: sha('a newer release') }] });
        await expect((await manager.install(game.id, 'ue4ss')).done).rejects.toMatchObject({ code: 'ARCHIVE_INVALID' });
        expect(readFileSync(bin('dwmapi.dll'), 'utf8')).toBe('proxy');
    });

    it('refuses a patch whose download does not have the SHA-256 the config names, and rolls the install back', async () => {
        const [patchPath] = Object.keys(ue4ssOf(def('palworld'), 'server').patches) as [string];
        withSpec({ patchHashes: { [patchPath]: sha('not what is served') } });
        await expect((await manager.install(game.id, 'ue4ss')).done).rejects.toMatchObject({ code: 'ARCHIVE_INVALID', message: expect.stringContaining(patchPath) });
        expect(existsSync(bin('dwmapi.dll'))).toBe(false);
        expect(existsSync(bin('Mods/BPModLoaderMod'))).toBe(false);

        withSpec({ patchHashes: { [patchPath]: sha('patched') } });
        await (await manager.install(game.id, 'ue4ss')).done;
        expect(readFileSync(bin('Mods/BPModLoaderMod/Scripts/main.lua'), 'utf8')).toBe('patched');
    });

    it('caps the size of loader and patch downloads, makes them cancellable, and logs the host each file comes from', async () => {
        const toFile = vi.spyOn(fake.core.downloads, 'toFile');
        withSpec({ sources: [{ type: 'url', url: DIRECT }] });
        await (await manager.install(game.id, 'ue4ss')).done;
        const optionsFor = (url: string) => toFile.mock.calls.find(([called]) => called === url)?.[2];
        expect(optionsFor(DIRECT)).toMatchObject({ maxBytes: LOADER_MAX_BYTES, signal: expect.any(AbortSignal) });
        expect(optionsFor(PATCH_URL)).toMatchObject({ maxBytes: 10 * 1024 * 1024, signal: expect.any(AbortSignal) });
        expect(LOADER_MAX_BYTES).toBeLessThanOrEqual(1024 * 1024 * 1024);

        const log = (fake.core.jobs.list()[0]?.log ?? []).map((line) => line.text);
        expect(log).toContainEqual(expect.stringMatching(/files\.example\.com.*set by this game's config/));
        expect(log).toContainEqual(expect.stringMatching(new RegExp(`Patching .* with a file from ${new URL(PATCH_URL).host.replace(/\./g, '\\.')}.*set by this game's config`)));
    });
});
