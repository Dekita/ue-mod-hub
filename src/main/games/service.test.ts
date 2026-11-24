import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GAME_CATALOG } from './testing/builtin-catalog';
import { AppError } from '@shared/errors';
import type { ModloaderStatus } from '@shared/types';
import { createGamesManager } from './service';
import type { GamesDeps, GamesManager } from './service';
import { detectEpicGames, detectInstalledGames, detectSteamGames } from './detect';
import { nullLogger } from '../base/logger';
import { createCatalogStore, staticCatalogStore } from './catalog/store';
import { createFakeCore, makeTempDir, writeTree } from './testing/fake-core';
import type { FakeCore } from './testing/fake-core';

let temp: { dir: string; cleanup: () => void };
let fake: FakeCore;
let deps: GamesDeps & { opened: string[]; spawned: string[]; running: Set<string> | null };
let games: GamesManager;

const status: ModloaderStatus = {
    kind: 'ue4ss',
    state: 'notInstalled',
    required: true,
    installedVersion: null,
    installedFrom: null,
    external: false,
    needsNexusLink: false,
    nexusUrl: null,
};

beforeEach(() => {
    temp = makeTempDir('games');
    fake = createFakeCore(temp.dir);
    fake.core.modloader = { status: vi.fn(async () => [status]), installAppMods: vi.fn(async () => 0) };
    const opened: string[] = [];
    const spawned: string[] = [];
    deps = {
        opened,
        spawned,
        running: new Set(),
        openExternal: async (url) => void opened.push(url),
        spawnExe: async (exe) => void spawned.push(exe),
        runningImages: async () => deps.running,
        detect: async () => [],
        vanillaPollMs: 5,
        catalog: staticCatalogStore(GAME_CATALOG),
    };
    games = createGamesManager(fake.core, deps);
    fake.core.games = games;
});
afterEach(() => {
    games.dispose();
    temp.cleanup();
});

function palworld(name = 'Palworld'): string {
    const root = join(temp.dir, 'steamapps', 'common', name);
    writeTree(root, { 'Palworld.exe': '', 'Pal/Content/Paks/a.pak': '', 'Pal/Binaries/Win64/Palworld-Win64-Shipping.exe': '' });
    return root;
}

describe('games manager', () => {
    it('adds a catalog game, lists it and makes it active', async () => {
        const root = palworld();
        const added = await games.add({ path: root });
        expect(added).toMatchObject({ id: 'palworld.steam.game', name: 'Palworld', nexusSlug: 'palworld', valid: true, custom: false, modloaders: [status] });
        expect(fake.settings.activeGameId).toBe('palworld.steam.game');
        expect(fake.emitted.some((e) => e.event === 'games.changed')).toBe(true);
        expect((await games.list()).map((g) => g.id)).toEqual(['palworld.steam.game']);
        expect(JSON.parse(readFileSync(join(fake.core.paths.stateDir, 'games.json'), 'utf8')).games).toHaveLength(1);
    });

    it('rejects unknown folders with GAME_INVALID unless added as custom', async () => {
        writeTree(temp.dir, { 'Foo/Foo.exe': '', 'Foo/Foo/Binaries/Win64/x.dll': '', 'Foo/Foo/Content/Paks/a.pak': '' });
        const path = join(temp.dir, 'Foo');
        await expect(games.add({ path })).rejects.toMatchObject({ code: 'GAME_INVALID' });
        const added = await games.add({ path, custom: { name: 'My Foo Game!', nexusSlug: 'foo' } });
        expect(added).toMatchObject({ id: 'custom-my-foo-game.steam.game', custom: true, name: 'My Foo Game!', nexusSlug: 'foo', valid: true });
        const resolved = await games.resolve(added.id);
        expect(resolved.paths.exe).toBe(join(path, 'Foo.exe'));
        expect(resolved.modloaderSpecs).toMatchObject([{ kind: 'ue4ss', required: false, sources: [{ type: 'github', repo: 'UE4SS-RE/RE-UE4SS', tag: 'v3.0.1' }] }]);
        await expect(games.add({ path: join(temp.dir, 'nope'), custom: { name: 'x', nexusSlug: null } })).rejects.toMatchObject({ code: 'GAME_INVALID' });
    });

    it('resolve distinguishes unknown ids from broken installs, and list never throws', async () => {
        const root = palworld();
        await games.add({ path: root });
        await expect(games.resolve('nope.steam.game')).rejects.toMatchObject({ code: 'GAME_NOT_FOUND' });
        writeFileSync(join(root, 'Palworld.exe.bak'), '');
        rmSync(join(root, 'Palworld.exe'));
        await expect(games.resolve('palworld.steam.game')).rejects.toMatchObject({ code: 'GAME_INVALID' });
        fake.core.mods.counts = async () => {
            throw new Error('mods broken');
        };
        const [listed] = await games.list();
        expect(listed).toMatchObject({ valid: false, installedModCount: 0, modloaders: [{ kind: 'ue4ss', state: 'notInstalled', required: true }] });
    });

    it('removing the active game picks another valid one', async () => {
        await games.add({ path: palworld() });
        writeTree(temp.dir, { 'T8/Polaris-Win64-Shipping.exe': '' });
        await games.add({ path: join(temp.dir, 'T8') });
        expect(fake.settings.activeGameId).toBe('palworld.steam.game');
        await games.remove('palworld.steam.game');
        expect(fake.settings.activeGameId).toBe('tekken8.steam.game');
        await games.remove('tekken8.steam.game');
        expect(fake.settings.activeGameId).toBeNull();
        await expect(games.remove('tekken8.steam.game')).rejects.toMatchObject({ code: 'GAME_NOT_FOUND' });
    });

    it('setActive and findByNexusSlug prefer the active game', async () => {
        await games.add({ path: palworld() });
        writeTree(temp.dir, { 'PalServer/PalServer.exe': '' });
        await games.add({ path: join(temp.dir, 'PalServer') });
        await games.setActive('palworld.steam.server');
        expect((await games.findByNexusSlug('PALWORLD'))?.id).toBe('palworld.steam.server');
        expect(await games.findByNexusSlug('skyrim')).toBeNull();
        await expect(games.setActive('nope')).rejects.toBeInstanceOf(AppError);
    });

    it('migrates the legacy store on first run', async () => {
        const root = palworld();
        mkdirSync(fake.core.paths.userData, { recursive: true });
        writeFileSync(
            join(fake.core.paths.userData, '[dek.ue.appdata].json'),
            JSON.stringify({ games: { active: 'palworld.steam.game', palworld: { steam: { game: root } } } }),
        );
        const listed = await games.list();
        expect(listed.map((g) => [g.id, g.valid])).toEqual([['palworld.steam.game', true]]);
        expect(fake.settings.activeGameId).toBe('palworld.steam.game');
        expect(existsSync(join(fake.core.paths.stateDir, 'games.json'))).toBe(true);
    });

    it('launches store games by the target app id and others by exe', async () => {
        writeTree(temp.dir, { 'FF7/ff7rebirth.exe': '' });
        await games.add({ path: join(temp.dir, 'FF7') });
        await games.launch('ff7rebirth.steam.game');
        expect(deps.opened).toEqual(['steam://rungameid/2909400']);

        writeTree(temp.dir, { 'PalServer/PalServer.exe': '' });
        await games.add({ path: join(temp.dir, 'PalServer') });
        await games.launch('palworld.steam.server');
        expect(deps.spawned).toEqual([join(temp.dir, 'PalServer', 'PalServer.exe')]);
        expect(deps.opened).not.toContain('steam://rungameid/1623730');
    });
});

describe('vanilla launch', () => {
    const sessionFile = () => join(fake.core.paths.stateDir, 'vanilla-sessions.json');
    const waitFor = async (check: () => boolean) => {
        for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 5));
        expect(check()).toBe(true);
    };

    it('persists disabled mods before launching and restores them when the game exits', async () => {
        await games.add({ path: palworld() });
        fake.mods.enabled = new Set(['nexus:1', 'local:a']);
        deps.spawnExe = async () => {
            // The session must be on disk before the game starts.
            expect(JSON.parse(readFileSync(sessionFile(), 'utf8')).sessions[0].modKeys).toEqual(['nexus:1', 'local:a']);
            expect(fake.mods.enabled.size).toBe(0);
            deps.running = new Set(['palworld-win64-shipping.exe']);
        };
        let polls = 0;
        deps.runningImages = async () => {
            polls++;
            return deps.running;
        };
        await games.launch('palworld.steam.game', { vanilla: true });
        expect(fake.mods.enabled.size).toBe(0);
        await waitFor(() => polls >= 2);
        expect(fake.mods.enabled.size).toBe(0);
        deps.running = new Set();
        await waitFor(() => fake.mods.enabled.size === 2);
        // the session file is rewritten just after the mods are re-enabled
        await waitFor(() => JSON.parse(readFileSync(sessionFile(), 'utf8')).sessions.length === 0);
    });

    it('restores immediately when the launch fails', async () => {
        await games.add({ path: palworld() });
        fake.mods.enabled = new Set(['nexus:1']);
        deps.spawnExe = async () => {
            throw new AppError('IO', 'nope');
        };
        await expect(games.launch('palworld.steam.game', { vanilla: true })).rejects.toMatchObject({ code: 'IO' });
        expect([...fake.mods.enabled]).toEqual(['nexus:1']);
    });

    it('restores a leftover session on the next app start, or before the next normal launch', async () => {
        await games.add({ path: palworld() });
        mkdirSync(fake.core.paths.stateDir, { recursive: true });
        const leftover = { version: 1, sessions: [{ gameId: 'palworld.steam.game', modKeys: ['nexus:9'], imageNames: ['palworld.exe'], startedAt: '' }] };
        writeFileSync(sessionFile(), JSON.stringify(leftover));

        // Normal launch path
        await games.launch('palworld.steam.game');
        expect([...fake.mods.enabled]).toEqual(['nexus:9']);

        // App start path (fresh manager)
        fake.mods.enabled.clear();
        writeFileSync(sessionFile(), JSON.stringify(leftover));
        games.dispose();
        games = createGamesManager(fake.core, deps);
        await games.list();
        await waitFor(() => fake.mods.enabled.has('nexus:9'));
    });

    it('keeps the session and refuses to launch when mods cannot be restored', async () => {
        await games.add({ path: palworld() });
        mkdirSync(fake.core.paths.stateDir, { recursive: true });
        writeFileSync(sessionFile(), JSON.stringify({ version: 1, sessions: [{ gameId: 'palworld.steam.game', modKeys: ['nexus:9'], imageNames: [], startedAt: '' }] }));
        fake.mods.failEnable = true;
        deps.running = null;
        await expect(games.launch('palworld.steam.game')).rejects.toMatchObject({ code: 'IO' });
        expect(deps.spawned).toEqual([]);
        expect(JSON.parse(readFileSync(sessionFile(), 'utf8')).sessions).toHaveLength(1);
    });
});

describe('detection', () => {
    it('finds steam games through app manifests and validates them', async () => {
        const library = join(temp.dir, 'lib');
        writeTree(library, {
            'steamapps/appmanifest_1623730.acf': '"AppState" { "appid" "1623730" "installdir" "Palworld" }',
            'steamapps/common/Palworld/Palworld.exe': '',
            'steamapps/appmanifest_2385860.acf': '"AppState" { "installdir" "Tekken" }',
        });
        const found = await detectSteamGames(GAME_CATALOG, [join(temp.dir, 'missing'), library], nullLogger);
        expect(found.map((f) => [f.definition.key, f.variant, f.path])).toEqual([['palworld', 'game', join(library, 'steamapps', 'common', 'Palworld')]]);
    });

    it('finds epic games from launcher manifests', async () => {
        const install = join(temp.dir, 'Epic', 'HogwartsLegacy');
        writeTree(install, { 'HogwartsLegacy.exe': '', '.egstore/a': '' });
        writeTree(temp.dir, {
            'manifests/a.item': JSON.stringify({ InstallLocation: install, DisplayName: 'Hogwarts' }),
            'manifests/b.item': '{broken',
            'manifests/c.item': JSON.stringify({ InstallLocation: join(temp.dir, 'nothing') }),
        });
        const found = await detectEpicGames(GAME_CATALOG, join(temp.dir, 'manifests'));
        expect(found.map((f) => [f.definition.key, f.platform])).toEqual([['hogwarts-legacy', 'epic']]);
    });

    it('returns nothing off Windows or when the registry has no Steam', async () => {
        expect(await detectInstalledGames(GAME_CATALOG, nullLogger, { platform: 'linux' })).toEqual([]);
        const run = async () => {
            throw new Error('not found');
        };
        expect(await detectInstalledGames(GAME_CATALOG, nullLogger, { platform: 'win32', run, epicManifestDir: join(temp.dir, 'none') })).toEqual([]);
    });

    it('marks detected games that are already managed', async () => {
        const root = palworld();
        await games.add({ path: root });
        deps.detect = async (catalog) => [{ definition: catalog.find((g) => g.key === 'palworld')!, platform: 'steam', variant: 'game', path: root }];
        expect(await games.detect()).toEqual([{ gameKey: 'palworld', name: 'Palworld', platform: 'steam', variant: 'game', path: root, alreadyManaged: true }]);
    });
});

describe('catalog reload', () => {
    const fooConfig = (name: string) =>
        JSON.stringify({ name, nexusSlug: 'foo', variants: { game: { platforms: { steam: { projectRoot: 'Foo', exe: 'Foo' } } } } });

    it('rescans, emits catalog.changed and games.changed, and marks games whose definition vanished as invalid', async () => {
        const builtinRoot = join(temp.dir, 'builtin-games');
        const userRoot = fake.core.paths.gameConfigsDir;
        writeTree(join(builtinRoot, 'foo'), { 'game.json': fooConfig('Foo'), 'card.webp': 'x' });
        games.dispose();
        games = createGamesManager(fake.core, { ...deps, catalog: createCatalogStore({ builtinRoot, userRoot }, nullLogger) });
        fake.core.games = games;
        expect(games.catalog().map((g) => g.name)).toEqual(['Foo']);
        expect(games.artFile('foo', 'card.webp')?.path).toBe(join(builtinRoot, 'foo', 'card.webp'));

        writeTree(temp.dir, { 'Foo/Foo.exe': '', 'Foo/Foo/Content/Paks/a.pak': '', 'Foo/Foo/Binaries/Win64/x.dll': '' });
        const added = await games.add({ path: join(temp.dir, 'Foo') });
        expect(added).toMatchObject({ id: 'foo.steam.game', name: 'Foo', valid: true });

        writeTree(join(userRoot, 'foo'), { 'game.json': fooConfig('My Foo') });
        fake.emitted.length = 0;
        const reloaded = await games.reloadCatalog();
        expect(reloaded).toMatchObject([{ key: 'foo', name: 'My Foo', source: 'user' }]);
        expect(fake.emitted.map((e) => e.event)).toEqual(['catalog.changed', 'games.changed']);
        expect((await games.list())[0]).toMatchObject({ name: 'My Foo', valid: true });

        rmSync(join(builtinRoot, 'foo'), { recursive: true });
        writeFileSync(join(userRoot, 'foo', 'game.json'), '{ nope');
        await expect(games.reloadCatalog()).rejects.toMatchObject({ code: 'INVALID_ARGS', message: expect.stringContaining('foo/game.json: is not valid JSON') });
        expect(games.catalog()).toEqual([]);
        expect(games.catalogProblems()).toHaveLength(1);
        expect((await games.list())[0]).toMatchObject({ id: 'foo.steam.game', name: 'foo', valid: false });
        await expect(games.resolve('foo.steam.game')).rejects.toMatchObject({ code: 'GAME_INVALID' });
    });

    it('gives custom games defaults for the catalog-only fields', async () => {
        writeTree(temp.dir, { 'Bar/Bar.exe': '', 'Bar/Bar/Binaries/Win64/x.dll': '', 'Bar/Bar/Content/Paks/a.pak': '' });
        const added = await games.add({ path: join(temp.dir, 'Bar'), custom: { name: 'Bar', nexusSlug: null } });
        const resolved = await games.resolve(added.id);
        expect(resolved.definition).toMatchObject({ custom: true, source: 'user', description: null, art: { card: null, backgrounds: [] }, defaultThemeId: null, themeVars: null });
    });
});
