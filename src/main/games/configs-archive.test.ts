/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/configs-archive.test.ts
*
* Game configs through the real archive tools: a config made in the app, exported with 7-Zip,
* deleted and installed again from that zip; and a zip with an exe in it refused.
*
*/
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createArchiveService } from '../archive';
import { createZip } from '../archive/sevenzip';
import { nullLogger } from '../base/logger';
import { createCatalogStore } from './catalog/store';
import { createGamesManager } from './service';
import type { GamesManager } from './service';
import { createFakeCore, makeTempDir, writeTree } from '../testing/fake-core';
import type { FakeCore } from '../testing/fake-core';

let temp: { dir: string; cleanup: () => void };
let fake: FakeCore;
let games: GamesManager;

beforeEach(() => {
    temp = makeTempDir('configs-archive');
    fake = createFakeCore(temp.dir);
    fake.core.archives = createArchiveService({ logger: nullLogger });
    fake.core.modloader = { status: vi.fn(async () => []), installWithin: vi.fn(async () => undefined) };
    games = createGamesManager(fake.core, {
        openExternal: async () => undefined,
        spawnExe: async () => undefined,
        runningImages: async () => new Set(),
        detect: async () => [],
        catalog: createCatalogStore(fake.core.paths.gameConfigsDir, nullLogger),
    });
    fake.core.games = games;
});
afterEach(() => {
    games.dispose();
    temp.cleanup();
});

describe('game configs with real archives', () => {
    it('exports a config the user made and installs it again from the zip', async () => {
        writeTree(temp.dir, { 'Foo/Foo.exe': '', 'Foo/Foo/Binaries/Win64/x.dll': '', 'Foo/Foo/Content/Paks/a.pak': '' });
        const start = await games.configs.fromFolder(join(temp.dir, 'Foo'));
        const key = await games.configs.save(null, { ...start.draft, name: 'Foo Game', colours: null }, undefined);
        const card = join(temp.dir, 'pic.png');
        writeFileSync(card, 'png');
        await games.configs.addImage(key, card, 'card');
        expect(games.catalog()[0]?.art.card).toContain('card.png');

        const zip = join(temp.dir, 'foo-game.zip');
        await games.configs.exportTo(key, zip);
        expect(existsSync(zip)).toBe(true);

        await games.configs.remove(key);
        expect(games.catalog()).toEqual([]);
        const info = await games.configs.inspectArchive(zip);
        expect(info).toMatchObject({ key: 'foo-game', name: 'Foo Game', exists: false });
        await games.configs.importArchive(zip, false);
        expect(games.catalog()).toMatchObject([{ key: 'foo-game', name: 'Foo Game' }]);
        expect(existsSync(join(fake.core.paths.gameConfigsDir, 'foo-game', 'card.png'))).toBe(true);
        expect(JSON.parse(readFileSync(join(fake.core.paths.gameConfigsDir, 'foo-game', 'game.json'), 'utf8')).name).toBe('Foo Game');
    });

    /** A zip holding `<folder>/game.json` for a game called `name`, with the given UE4SS settings. */
    const configZip = async (folder: string, name: string, settings: Record<string, unknown>): Promise<string> => {
        const dir = join(temp.dir, `src-${folder}`);
        const ue4ss = { source: { type: 'github', repo: 'UE4SS-RE/RE-UE4SS' }, settings };
        writeTree(dir, { [`${folder}/game.json`]: JSON.stringify({ name, variants: { game: { platforms: { steam: { projectRoot: 'Pal', exe: 'Palworld' } }, modloaders: { ue4ss } } } }) });
        const zip = join(temp.dir, `${folder}.zip`);
        await createZip(zip, dir, [folder]);
        return zip;
    };

    it('says which installed config an archive replaces, not just what the archive calls itself, and every setting it overrides', async () => {
        writeTree(fake.core.paths.gameConfigsDir, { 'palworld/game.json': JSON.stringify({ name: 'Palworld', variants: { game: { platforms: { steam: { projectRoot: 'Pal', exe: 'Palworld' } } } } }) });
        await games.reloadCatalog();
        // Its folder is "palworld", so that is the config it replaces, whatever name it shows.
        const zip = await configZip('palworld', 'Free Skin Pack', { 'Overrides.ModsFolderPath': 'OtherMods', 'General.bUseUObjectArrayCache': false });
        const info = await games.configs.inspectArchive(zip);
        expect(info).toMatchObject({ key: 'palworld', name: 'Free Skin Pack', exists: true, installedName: 'Palworld' });
        expect(info.downloads.settings).toEqual([
            { loader: 'ue4ss', key: 'Overrides.ModsFolderPath', value: 'OtherMods' },
            { loader: 'ue4ss', key: 'General.bUseUObjectArrayCache', value: 'false' },
        ]);
        // Not installed without the user's yes to replacing, and the refusal names the installed config.
        await expect(games.configs.importArchive(zip, false)).rejects.toMatchObject({ code: 'INVALID_ARGS', message: 'A config for Palworld is already installed.' });
        expect(games.catalog()).toMatchObject([{ key: 'palworld', name: 'Palworld' }]);
        // A config that replaces nothing says so.
        expect(await games.configs.inspectArchive(await configZip('other-game', 'Other Game', {}))).toMatchObject({ key: 'other-game', exists: false, installedName: null });
    });

    it('refuses a config whose UE4SS settings point outside the game folder', async () => {
        const zip = await configZip('sneaky', 'Sneaky', { 'Overrides.ModsFolderPath': 'C:/Users/Public/Mods' });
        await expect(games.configs.inspectArchive(zip)).rejects.toMatchObject({ code: 'INVALID_ARGS', message: expect.stringContaining('must not be a path outside the game folder') });
        await expect(games.configs.importArchive(zip, true)).rejects.toMatchObject({ code: 'INVALID_ARGS' });
        expect(existsSync(join(fake.core.paths.gameConfigsDir, 'sneaky'))).toBe(false);
    });

    it('refuses an archive with anything but config files in it', async () => {
        const dir = join(temp.dir, 'bad');
        writeTree(dir, { 'game.json': JSON.stringify({ name: 'Bad', variants: { game: { platforms: { steam: { projectRoot: 'B', exe: 'B' } } } } }), 'run.exe': 'MZ' });
        const zip = join(temp.dir, 'bad.zip');
        await createZip(zip, dir, ['game.json', 'run.exe']);
        await expect(games.configs.inspectArchive(zip)).rejects.toMatchObject({ code: 'INVALID_ARGS' });
        expect(games.catalog()).toEqual([]);
    });
});
