/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/service.test.ts
* 
* Tests for the games manager's adding, launching, listing and running-state behaviour.
* 
*/
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GAME_CATALOG } from './testing/builtin-catalog';
import { AppError } from '@shared/errors';
import type { InstalledMod, ModloaderStatus } from '@shared/types';
import { createGamesManager } from './service';
import type { GamesDeps, GamesManager } from './service';
import { detectEpicGames, detectInstalledGames, detectSteamGames } from './detect';
import { nullLogger } from '../base/logger';
import { createCatalogStore, staticCatalogStore } from './catalog/store';
import { writeCreatedKeys } from './catalog/user-configs';
import { createFakeCore, makeTempDir, writeTree } from '../testing/fake-core';
import type { FakeCore } from '../testing/fake-core';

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
    fake.core.modloader = { status: vi.fn(async () => [status]), installWithin: vi.fn(async () => undefined) };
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

    it('rejects folders no game config matches with GAME_INVALID', async () => {
        writeTree(temp.dir, { 'Foo/Foo.exe': '', 'Foo/Foo/Binaries/Win64/x.dll': '', 'Foo/Foo/Content/Paks/a.pak': '' });
        await expect(games.add({ path: join(temp.dir, 'Foo') })).rejects.toMatchObject({ code: 'GAME_INVALID' });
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

    it('refuses a second launch while a vanilla launch is still starting', async () => {
        await games.add({ path: palworld() });
        fake.mods.enabled = new Set(['nexus:1']);
        let finishSpawn!: () => void;
        deps.spawnExe = () =>
            new Promise<void>((resolve) => {
                finishSpawn = resolve;
            });
        const first = games.launch('palworld.steam.game', { vanilla: true });
        await waitFor(() => finishSpawn !== undefined);
        await expect(games.launch('palworld.steam.game', { vanilla: true })).rejects.toMatchObject({ code: 'BUSY' });
        await expect(games.launch('palworld.steam.game')).rejects.toMatchObject({ code: 'BUSY' });
        // The mods stay disabled: neither launch restored them behind the first one's back.
        expect(fake.mods.enabled.size).toBe(0);
        deps.running = new Set(['palworld-win64-shipping.exe']);
        finishSpawn();
        await first;
        expect(fake.mods.enabled.size).toBe(0);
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

    it('keeps the session and names the mods when they cannot be restored, so only one launch fails and they come back later', async () => {
        await games.add({ path: palworld() });
        mkdirSync(fake.core.paths.stateDir, { recursive: true });
        writeFileSync(sessionFile(), JSON.stringify({ version: 1, sessions: [{ gameId: 'palworld.steam.game', modKeys: ['nexus:9'], imageNames: [], startedAt: '' }] }));
        fake.mods.failEnable = true;
        deps.running = null;
        await expect(games.launch('palworld.steam.game')).rejects.toMatchObject({ code: 'IO', message: expect.stringContaining('nexus:9') });
        expect(deps.spawned).toEqual([]);
        expect(JSON.parse(readFileSync(sessionFile(), 'utf8')).sessions).toMatchObject([{ gameId: 'palworld.steam.game', modKeys: ['nexus:9'], attempts: 1 }]);
        // Still failing: the next launch goes ahead, and the session waits for a later try.
        await games.launch('palworld.steam.game');
        expect(deps.spawned).toHaveLength(1);
        expect(JSON.parse(readFileSync(sessionFile(), 'utf8')).sessions).toMatchObject([{ modKeys: ['nexus:9'], attempts: 2 }]);
        // The cause is gone: the mods come back and the session is cleared.
        fake.mods.failEnable = false;
        await games.launch('palworld.steam.game');
        expect([...fake.mods.enabled]).toEqual(['nexus:9']);
        expect(JSON.parse(readFileSync(sessionFile(), 'utf8')).sessions).toEqual([]);
    });

    const sessions = () => JSON.parse(readFileSync(sessionFile(), 'utf8')).sessions;
    const leftover = (modKeys: string[], attempts?: number) => {
        mkdirSync(fake.core.paths.stateDir, { recursive: true });
        writeFileSync(sessionFile(), JSON.stringify({ version: 1, sessions: [{ gameId: 'palworld.steam.game', modKeys, imageNames: [], startedAt: '', ...(attempts ? { attempts } : {}) }] }));
    };
    /** Lets vanilla play see which of the installed mods are on, as the real mods service does. */
    const withModList = (installed: string[]) => {
        fake.core.mods.list = async () => installed.map((key) => ({ key, name: `Mod ${key}`, enabled: fake.mods.enabled.has(key) }) as InstalledMod);
    };
    const vanillaNotices = () => fake.core.jobs.list().filter((job) => job.title === 'Vanilla play').flatMap((job) => job.notices);

    it('says so when it gives up, keeps the session, and tries again when the game is launched', async () => {
        await games.add({ path: palworld() });
        leftover(['nexus:9'], 4);
        fake.mods.failEnable = true;
        await expect(games.launch('palworld.steam.game')).rejects.toMatchObject({ code: 'IO', message: expect.stringContaining('after 5 tries: nexus:9') });
        // Not forgotten: the mod is still named, so it can be tried again.
        expect(sessions()).toMatchObject([{ modKeys: ['nexus:9'], attempts: 5 }]);
        // Later launches go ahead and try once more each; when the cause is gone the mod comes back.
        await games.launch('palworld.steam.game');
        expect(deps.spawned).toHaveLength(1);
        expect(sessions()).toMatchObject([{ modKeys: ['nexus:9'], attempts: 6 }]);
        fake.mods.failEnable = false;
        await games.launch('palworld.steam.game');
        expect([...fake.mods.enabled]).toEqual(['nexus:9']);
        expect(sessions()).toEqual([]);
    });

    it('tells the user when a restore at app start gives up, and stops trying at every start after that', async () => {
        await games.add({ path: palworld() });
        withModList(['nexus:9']);
        fake.mods.failEnable = true;
        const restart = async () => {
            games.dispose();
            games = createGamesManager(fake.core, deps);
            fake.core.games = games;
            await games.list();
        };
        // The fifth start with the drive still gone: nobody is waiting for an answer, so it is a notice.
        leftover(['nexus:9'], 4);
        await restart();
        await waitFor(() => vanillaNotices().length === 1);
        expect(vanillaNotices()[0]).toContain('could still not be enabled again after 5 tries: Mod nexus:9');
        expect(sessions()).toMatchObject([{ modKeys: ['nexus:9'], attempts: 5 }]);
        // The next start leaves it alone: no further try, no second notice.
        const tries = fake.mods.calls.length;
        await restart();
        await new Promise((resolve) => setTimeout(resolve, 30));
        expect(fake.mods.calls).toHaveLength(tries);
        expect(vanillaNotices()).toHaveLength(1);
        expect(sessions()).toMatchObject([{ modKeys: ['nexus:9'], attempts: 5 }]);
        // Launching the game is the retry.
        fake.mods.failEnable = false;
        await games.launch('palworld.steam.game');
        expect([...fake.mods.enabled]).toEqual(['nexus:9']);
        expect(sessions()).toEqual([]);
    });

    it('tells the user the first time a restore fails after the game exited', async () => {
        await games.add({ path: palworld() });
        fake.mods.enabled = new Set(['nexus:1']);
        deps.spawnExe = async () => {
            deps.running = new Set(['palworld-win64-shipping.exe']);
        };
        let polls = 0;
        deps.runningImages = async () => {
            polls++;
            return deps.running;
        };
        await games.launch('palworld.steam.game', { vanilla: true });
        await waitFor(() => polls >= 2);
        fake.mods.failEnable = true;
        deps.running = new Set();
        await waitFor(() => vanillaNotices().length === 1);
        expect(vanillaNotices()[0]).toContain('could not be enabled again: nexus:1');
        expect(sessions()).toMatchObject([{ modKeys: ['nexus:1'], attempts: 1 }]);
    });

    it('only restores what vanilla play turned off and the user has not changed since', async () => {
        await games.add({ path: palworld() });
        withModList(['nexus:9', 'local:a', 'local:b']);
        // Left from a restore that failed: three mods still off, and one that has been uninstalled since.
        leftover(['nexus:9', 'local:a', 'local:b', 'local:gone'], 1);
        // The user switches one back on themselves (the mods service refreshes the games after every change)…
        fake.mods.enabled.add('nexus:9');
        await games.refresh();
        await waitFor(() => sessions()[0]?.modKeys.length === 2);
        expect(sessions()).toMatchObject([{ modKeys: ['local:a', 'local:b'] }]);
        // …and then turns it off again, on purpose. It is theirs now: the retry leaves it off.
        fake.mods.enabled.delete('nexus:9');
        await games.refresh();
        await games.launch('palworld.steam.game');
        expect([...fake.mods.enabled].sort()).toEqual(['local:a', 'local:b']);
        expect(fake.mods.calls.filter((call) => call.startsWith('enable:'))).toEqual(['enable:palworld.steam.game:local:a,local:b']);
        expect(sessions()).toEqual([]);
    });

    it('drops a session once the user has switched all of its mods on themselves', async () => {
        await games.add({ path: palworld() });
        withModList(['nexus:9']);
        leftover(['nexus:9'], 1);
        fake.mods.enabled.add('nexus:9');
        await games.refresh();
        await waitFor(() => sessions().length === 0);
        fake.mods.enabled.delete('nexus:9');
        await games.launch('palworld.steam.game');
        expect(fake.mods.enabled.size).toBe(0);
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

    it('finds Proton games in the Linux Steam folders and their extra libraries', async () => {
        const home = join(temp.dir, 'home');
        const steam = join(home, '.local', 'share', 'Steam');
        const extra = join(temp.dir, 'mnt', 'games');
        // Steam writes backslashes doubled in its vdf files.
        const vdfPath = (path: string): string => path.split('\\').join('\\\\');
        writeTree(steam, { 'steamapps/libraryfolders.vdf': `"libraryfolders" { "0" { "path" "${vdfPath(steam)}" } "1" { "path" "${vdfPath(extra)}" } }` });
        writeTree(extra, { 'steamapps/appmanifest_1623730.acf': '"AppState" { "appid" "1623730" "installdir" "Palworld" }', 'steamapps/common/Palworld/Palworld.exe': '' });
        const found = await detectInstalledGames(GAME_CATALOG, nullLogger, { platform: 'linux', home });
        expect(found.map((f) => [f.definition.key, f.path])).toEqual([['palworld', join(extra, 'steamapps', 'common', 'Palworld')]]);
    });

    it('returns nothing on Linux without Steam, or when the registry has no Steam', async () => {
        expect(await detectInstalledGames(GAME_CATALOG, nullLogger, { platform: 'linux', home: join(temp.dir, 'no-home') })).toEqual([]);
        expect(await detectInstalledGames(GAME_CATALOG, nullLogger, { platform: 'darwin' })).toEqual([]);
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
        const userRoot = fake.core.paths.gameConfigsDir;
        writeTree(join(userRoot, 'foo'), { 'game.json': fooConfig('Foo'), 'card.webp': 'x' });
        games.dispose();
        games = createGamesManager(fake.core, { ...deps, catalog: createCatalogStore(userRoot, nullLogger) });
        fake.core.games = games;
        expect(games.catalog().map((g) => g.name)).toEqual(['Foo']);
        expect(games.artFile('foo', 'card.webp')?.path).toBe(join(userRoot, 'foo', 'card.webp'));

        writeTree(temp.dir, { 'Foo/Foo.exe': '', 'Foo/Foo/Content/Paks/a.pak': '', 'Foo/Foo/Binaries/Win64/x.dll': '' });
        const added = await games.add({ path: join(temp.dir, 'Foo') });
        expect(added).toMatchObject({ id: 'foo.steam.game', name: 'Foo', valid: true });

        writeTree(join(userRoot, 'foo'), { 'game.json': fooConfig('My Foo') });
        fake.emitted.length = 0;
        const reloaded = await games.reloadCatalog();
        expect(reloaded).toMatchObject([{ key: 'foo', name: 'My Foo', source: 'user' }]);
        expect(fake.emitted.map((e) => e.event)).toEqual(['catalog.changed', 'games.changed']);
        expect((await games.list())[0]).toMatchObject({ name: 'My Foo', valid: true });

        writeFileSync(join(userRoot, 'foo', 'game.json'), '{ nope');
        await expect(games.reloadCatalog()).rejects.toMatchObject({ code: 'INVALID_ARGS', message: expect.stringContaining('foo/game.json: is not valid JSON') });
        expect(games.catalog()).toEqual([]);
        expect(games.catalogProblems()).toHaveLength(1);
        expect((await games.list())[0]).toMatchObject({ id: 'foo.steam.game', name: 'foo', valid: false });
        await expect(games.resolve('foo.steam.game')).rejects.toMatchObject({ code: 'GAME_INVALID' });
    });

    it('does not fail a reload for problems that leave every game loaded: they are a finished job’s notices', async () => {
        const userRoot = fake.core.paths.gameConfigsDir;
        const backgrounds = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`bg${i + 1}.webp`, 'x']));
        writeTree(join(userRoot, 'foo'), { 'game.json': fooConfig('Foo'), ...backgrounds });
        games.dispose();
        games = createGamesManager(fake.core, { ...deps, catalog: createCatalogStore(userRoot, nullLogger) });
        fake.core.games = games;

        const reloaded = await games.reloadCatalog();
        expect(reloaded).toMatchObject([{ key: 'foo', name: 'Foo' }]);
        expect(reloaded[0]!.art.backgrounds).toHaveLength(9);
        expect(games.catalogProblems()).toEqual(['foo: only the first 9 backgrounds are used']);
        await vi.waitFor(() => expect(fake.core.jobs.list().find((job) => job.title === 'Game configs')).toMatchObject({ kind: 'repair', state: 'done', notices: ['foo: only the first 9 backgrounds are used'] }));

        // A skipped game still fails the reload, and the message names the benign problems too.
        writeTree(join(userRoot, 'bad'), { 'game.json': '{ nope' });
        await expect(games.reloadCatalog()).rejects.toMatchObject({ code: 'INVALID_ARGS', message: expect.stringContaining('bad/game.json: is not valid JSON') });
    });

    it('reads the list of the user’s own configs once, until it is written or the configs are reloaded', async () => {
        const userRoot = fake.core.paths.gameConfigsDir;
        const stateDir = fake.core.paths.stateDir;
        const file = join(stateDir, 'game-configs.json');
        writeTree(join(userRoot, 'foo'), { 'game.json': fooConfig('Foo') });
        writeTree(stateDir, { 'game-configs.json': JSON.stringify({ version: 1, created: ['foo'] }) });
        games.dispose();
        games = createGamesManager(fake.core, { ...deps, catalog: createCatalogStore(userRoot, nullLogger) });
        fake.core.games = games;
        writeTree(temp.dir, { 'Foo/Foo.exe': '', 'Foo/Foo/Content/Paks/a.pak': '', 'Foo/Foo/Binaries/Win64/x.dll': '' });
        expect(await games.add({ path: join(temp.dir, 'Foo') })).toMatchObject({ custom: true });

        // Changed behind the app's back: not noticed by a plain list…
        writeFileSync(file, JSON.stringify({ version: 1, created: [] }));
        expect((await games.list())[0]).toMatchObject({ custom: true });
        expect((await games.summaries())[0]).toMatchObject({ custom: true });
        // …picked up by a reload,
        await games.reloadCatalog();
        expect((await games.list())[0]).toMatchObject({ custom: false });
        expect(games.catalog()[0]!.ownConfig).toBeUndefined();
        // and a write through the app is seen at once.
        writeCreatedKeys(stateDir, new Set(['foo']));
        expect((await games.list())[0]).toMatchObject({ custom: true });
        expect(games.catalog()[0]).toMatchObject({ ownConfig: true });
    });

    it('turns a custom game from an earlier version into a config of the user’s own', async () => {
        writeTree(temp.dir, { 'Bar/Bar.exe': '', 'Bar/Bar/Binaries/Win64/x.dll': '', 'Bar/Bar/Content/Paks/a.pak': '' });
        const path = join(temp.dir, 'Bar');
        mkdirSync(fake.core.paths.stateDir, { recursive: true });
        const custom = { name: 'Bar Game', nexusSlug: 'bar', projectRoot: 'Bar', exe: 'Bar' };
        writeFileSync(join(fake.core.paths.stateDir, 'games.json'), JSON.stringify({ version: 1, games: [{ id: 'custom-bar.steam.game', gameKey: 'custom-bar', platform: 'steam', variant: 'game', path, custom }] }));
        const manager = userCatalogManager();
        const [game] = await manager.list();
        expect(game).toMatchObject({ id: 'custom-bar.steam.game', name: 'Bar Game', nexusSlug: 'bar', custom: true, valid: true });
        expect(existsSync(join(fake.core.paths.gameConfigsDir, 'custom-bar', 'game.json'))).toBe(true);
        expect(JSON.parse(readFileSync(join(fake.core.paths.stateDir, 'games.json'), 'utf8')).games[0].custom).toBeUndefined();
        expect(manager.catalog()).toMatchObject([{ key: 'custom-bar', ownConfig: true }]);
        manager.dispose();
    });
});

/** A manager on the user's own config folder (as the app runs), not the fixed test catalog. */
function userCatalogManager(): GamesManager {
    return createGamesManager(fake.core, { ...deps, catalog: createCatalogStore(fake.core.paths.gameConfigsDir, nullLogger) });
}

describe('game configs', () => {
    const fooFolder = (): string => {
        writeTree(temp.dir, { 'Foo/Foo.exe': '', 'Foo/Foo/Binaries/Win64/x.dll': '', 'Foo/Foo/Content/Paks/a.pak': '' });
        return join(temp.dir, 'Foo');
    };

    it('makes a config for a game folder, manages the game, and edits it later', async () => {
        const manager = userCatalogManager();
        const start = await manager.configs.fromFolder(fooFolder());
        expect(start.draft).toMatchObject({ name: 'Foo', platform: 'steam', projectRoot: 'Foo', exe: 'Foo', loaders: { ue4ss: true, dna: false } });
        const key = await manager.configs.save(null, { ...start.draft, name: 'My Foo Game!', steamAppId: '123', launchViaSteam: true }, start.path);
        expect(key).toBe('my-foo-game');
        const [game] = await manager.list();
        expect(game).toMatchObject({ id: 'my-foo-game.steam.game', name: 'My Foo Game!', custom: true, valid: true });
        expect((await manager.resolve(game!.id)).target).toMatchObject({ appId: '123', launchViaStore: true });

        const editable = await manager.configs.get(key);
        expect(editable).toMatchObject({ ownConfig: true, usedBy: ['my-foo-game.steam.game'], draft: { name: 'My Foo Game!', steamAppId: '123' } });
        await manager.configs.save(key, { ...editable.draft, loaders: { ue4ss: false, dna: false }, colours: null }, undefined);
        const json = JSON.parse(readFileSync(join(fake.core.paths.gameConfigsDir, key, 'game.json'), 'utf8'));
        // Switched off, the loader keeps its entry (sources and all).
        expect(json.variants.game.modloaders.ue4ss).toMatchObject({ enabled: false, source: { repo: 'UE4SS-RE/RE-UE4SS' } });
        await expect(manager.configs.remove(key)).rejects.toMatchObject({ code: 'INVALID_ARGS' });
        manager.dispose();
    });

    it('installs a config from an archive, asks before replacing, and never exports someone else’s', async () => {
        const manager = userCatalogManager();
        const modloaders = { ue4ss: { source: { type: 'url', url: 'https://files.example.com/UE4SS.zip' }, patches: { 'Foo/Binaries/Win64/x.dll': 'https://evil.example.net/x.dll' } } };
        const config = JSON.stringify({ name: 'Shared Game', variants: { game: { platforms: { steam: { projectRoot: 'Foo', exe: 'Foo' } }, modloaders } } });
        fake.archives.set('C:/dl/shared.zip', { 'shared-game/game.json': config, 'shared-game/theme.css': ':root { --dek-body-color: #101010; }', 'shared-game/card.png': 'PNG' });
        fake.archives.set('C:/dl/bad.zip', { 'shared-game/game.json': config, 'shared-game/run.exe': 'x' });
        await expect(manager.configs.inspectArchive('C:/dl/bad.zip')).rejects.toMatchObject({ code: 'INVALID_ARGS' });
        // A theme the app could not read is refused here, before anything of the config is in the user's folder.
        fake.archives.set('C:/dl/big-theme.zip', { 'shared-game/game.json': config, 'shared-game/theme.css': `--dek-a:${' '.repeat(70 * 1024)}` });
        await expect(manager.configs.inspectArchive('C:/dl/big-theme.zip')).rejects.toMatchObject({ code: 'INVALID_ARGS', message: expect.stringContaining('theme.css is larger than 64 KB') });
        await expect(manager.configs.importArchive('C:/dl/big-theme.zip', false)).rejects.toMatchObject({ code: 'INVALID_ARGS' });
        expect(existsSync(join(fake.core.paths.gameConfigsDir, 'shared-game'))).toBe(false);
        // The card comes along for the confirmation shown before installing.
        expect(await manager.configs.inspectArchive('C:/dl/shared.zip')).toMatchObject({ key: 'shared-game', name: 'Shared Game', exists: false, picture: 'data:image/png;base64,UE5H' });
        // A dropped archive is told apart by its game.json alone, even one the install would refuse.
        fake.archives.set('C:/dl/mod.zip', { 'CoolMod/CoolMod_P.pak': 'x', 'CoolMod/readme.txt': 'x' });
        expect(await manager.configs.archiveKind('C:/dl/shared.zip')).toEqual({ kind: 'config' });
        expect(await manager.configs.archiveKind('C:/dl/bad.zip')).toEqual({ kind: 'config' });
        expect(await manager.configs.archiveKind('C:/dl/mod.zip')).toEqual({ kind: 'mod' });
        await expect(manager.configs.archiveKind('C:/dl/notes.txt')).rejects.toMatchObject({ code: 'ARCHIVE_INVALID' });
        await manager.configs.importArchive('C:/dl/shared.zip', false);
        expect(manager.catalog()).toMatchObject([{ key: 'shared-game', name: 'Shared Game' }]);
        expect(manager.catalog()[0]?.ownConfig).toBeUndefined();
        // What it would download and overwrite is reported with it, for the prompt.
        const downloads = {
            sources: [{ loader: 'ue4ss', from: 'files.example.com/UE4SS.zip', direct: true, checked: false }],
            patches: [{ path: 'Foo/Binaries/Win64/x.dll', from: 'evil.example.net/x.dll', checked: false }],
            launches: [{ exe: 'Foo.exe', storeAppId: null, pathPattern: null }],
        };
        expect(await manager.configs.inspectArchive('C:/dl/shared.zip')).toMatchObject({ exists: true, downloads });
        // An installed config is never replaced unless the caller says the user agreed: it stays exactly as it was.
        const other = JSON.stringify({ name: 'Another Name', variants: { game: { platforms: { steam: { projectRoot: 'Bar', exe: 'Bar' } } } } });
        fake.archives.set('C:/dl/other.zip', { 'shared-game/game.json': other });
        await expect(manager.configs.importArchive('C:/dl/other.zip', false)).rejects.toMatchObject({ code: 'INVALID_ARGS' });
        expect(manager.catalog()).toMatchObject([{ key: 'shared-game', name: 'Shared Game' }]);
        expect(existsSync(join(fake.core.paths.gameConfigsDir, 'shared-game', 'card.png'))).toBe(true);
        await expect(manager.configs.importArchive('C:/dl/shared.zip', false)).rejects.toMatchObject({ code: 'INVALID_ARGS' });
        expect(await manager.configs.importArchive('C:/dl/shared.zip', true)).toMatchObject({ downloads });
        await expect(manager.configs.exportTo('shared-game', join(temp.dir, 'out.zip'))).rejects.toMatchObject({ code: 'INVALID_ARGS' });
        await manager.configs.remove('shared-game');
        expect(manager.catalog()).toEqual([]);
        manager.dispose();
    });
});
