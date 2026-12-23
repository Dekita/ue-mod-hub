/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/validate.test.ts
* 
* Tests for matching game folders against the catalog and building their paths.
* 
*/
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GAME_CATALOG } from './testing/builtin-catalog';
import { detectCustomLayout, matchCatalog, matchesPathPattern, validateTarget } from './validate';
import { buildGamePaths } from './game-paths';
import { makeTempDir, writeTree } from '../testing/fake-core';

let temp: { dir: string; cleanup: () => void };
beforeEach(() => {
    temp = makeTempDir('validate');
});
afterEach(() => temp.cleanup());

describe('matchCatalog', () => {
    it('recognises Palworld on steam and builds its paths', async () => {
        const root = join(temp.dir, 'Palworld');
        writeTree(root, { 'Palworld.exe': '', 'Pal/Content/Paks/Pal-Windows.pak': '' });
        const match = await matchCatalog(root, GAME_CATALOG);
        expect(match?.definition.key).toBe('palworld');
        expect(match?.platform).toBe('steam');
        expect(match?.variant).toBe('game');

        const paths = await buildGamePaths(root, 'steam', match!.target);
        expect(paths.exe).toBe(join(root, 'Palworld.exe'));
        expect(paths.binaries).toBe(join(root, 'Pal', 'Binaries', 'Win64'));
        expect(paths.pakMods).toBe(join(root, 'Pal', 'Content', 'Paks', '~mods'));
        expect(paths.logicMods).toBe(join(root, 'Pal', 'Content', 'Paks', 'LogicMods'));
        expect(paths.ue4ssRoot).toBe(paths.binaries);
        expect(paths.ue4ssMods).toBe(join(paths.binaries, 'Mods'));
    });

    it('uses the nested ue4ss folder when it has the settings file', async () => {
        const root = join(temp.dir, 'Game');
        writeTree(root, { 'Palworld.exe': '', 'Pal/Binaries/Win64/ue4ss/UE4SS-settings.ini': '' });
        const target = GAME_CATALOG.find((g) => g.key === 'palworld')!.variants.game!.platforms.steam!;
        const paths = await buildGamePaths(root, 'steam', target);
        expect(paths.ue4ssRoot).toBe(join(root, 'Pal', 'Binaries', 'Win64', 'ue4ss'));
    });

    it('recognises the Palworld dedicated server as the server variant', async () => {
        const root = join(temp.dir, 'PalServer');
        writeTree(root, { 'PalServer.exe': '' });
        const match = await matchCatalog(root, GAME_CATALOG);
        expect(match?.variant).toBe('server');
        expect(match?.target.appId).toBe('2394010');
    });

    it('requires .egstore for epic and WinGDK for xbox', async () => {
        const epic = join(temp.dir, 'Epic', 'Hogwarts');
        writeTree(epic, { 'HogwartsLegacy.exe': '', '.egstore/x.manifest': '' });
        expect((await matchCatalog(epic, GAME_CATALOG))?.platform).toBe('epic');

        const xbox = join(temp.dir, 'Xbox');
        writeTree(xbox, { 'gamelaunchhelper.exe': '' });
        expect(await matchCatalog(xbox, GAME_CATALOG)).toBeNull();
        writeTree(xbox, { 'Pal/Binaries/WinGDK/x.dll': '' });
        const match = await matchCatalog(xbox, GAME_CATALOG);
        expect(match?.platform).toBe('xbox');
        expect((await buildGamePaths(xbox, 'xbox', match!.target)).binaries).toBe(join(xbox, 'Pal', 'Binaries', 'WinGDK'));
    });

    it('tells the Stellar Blade demo from the full game by path', async () => {
        const demo = join(temp.dir, 'StellarBladeDemo');
        const full = join(temp.dir, 'StellarBlade');
        writeTree(demo, { 'SB.exe': '' });
        writeTree(full, { 'SB.exe': '' });
        expect((await matchCatalog(demo, GAME_CATALOG))?.variant).toBe('demo');
        expect((await matchCatalog(full, GAME_CATALOG))?.variant).toBe('game');
    });

    it('returns null for unknown folders and missing paths', async () => {
        writeTree(temp.dir, { 'Other.exe': '' });
        expect(await matchCatalog(temp.dir, GAME_CATALOG)).toBeNull();
        expect(await matchCatalog(join(temp.dir, 'missing'), GAME_CATALOG)).toBeNull();
    });

    it('validateTarget fails once the exe is gone', async () => {
        const target = GAME_CATALOG.find((g) => g.key === 'tekken8')!.variants.game!.platforms.steam!;
        expect(await validateTarget(temp.dir, 'steam', target)).toBe(false);
        writeTree(temp.dir, { 'Polaris-Win64-Shipping.exe': '' });
        expect(await validateTarget(temp.dir, 'steam', target)).toBe(true);
    });
});

describe('detectCustomLayout', () => {
    it('finds the project and a root exe named after it', async () => {
        writeTree(temp.dir, { 'Foo.exe': '', 'Foo/Binaries/Win64/Foo-Win64-Shipping.exe': '', 'Foo/Content/Paks/a.pak': '', 'Engine/Binaries/x': '' });
        expect(await detectCustomLayout(temp.dir)).toEqual({ platform: 'steam', projectRoot: 'Foo', exe: 'Foo' });
    });

    it('falls back to the shipping exe', async () => {
        writeTree(temp.dir, { 'UnrealCEFSubProcess.exe': '', 'Bar/Binaries/Win64/Bar-Win64-Shipping.exe': '', 'Bar/Content/Paks/a.pak': '' });
        expect(await detectCustomLayout(temp.dir)).toEqual({ platform: 'steam', projectRoot: 'Bar', exe: 'Bar/Binaries/Win64/Bar-Win64-Shipping' });
    });

    it('rejects non-Unreal folders', async () => {
        writeTree(temp.dir, { 'Game.exe': '', 'data/file.bin': '' });
        expect(await detectCustomLayout(temp.dir)).toBeNull();
    });
});

describe('matchesPathPattern', () => {
    it('tells the demo from the full game by its folder, with either slash and any case', () => {
        expect(matchesPathPattern('D:\\Steam\\steamapps\\common\\StellarBladeDemo', '/StellarBladeDemo')).toBe(true);
        expect(matchesPathPattern('d:/steam/steamapps/common/stellarbladedemo', '/StellarBladeDemo')).toBe(true);
        expect(matchesPathPattern('D:\\Steam\\steamapps\\common\\StellarBlade', '/StellarBladeDemo')).toBe(false);
        expect(matchesPathPattern('D:\\Anything', undefined)).toBe(true);
        expect(matchesPathPattern('D:\\Games\\Foo Demo', 'Demo$')).toBe(true);
    });

    it('never stalls on a pattern from a config, and matches nothing with one it does not run', () => {
        const path = `C:/${','.repeat(250)}`;
        const started = performance.now();
        expect(matchesPathPattern(path, '^(.*?,?){18}#')).toBe(false);
        expect(matchesPathPattern(`${path}!`, '^C:/(,+)+$')).toBe(false);
        expect(performance.now() - started).toBeLessThan(500);
        expect(matchesPathPattern('C:/aa', '(a)\\1')).toBe(false);
        expect(matchesPathPattern('C:/a', '(?=a)')).toBe(false);
    });
});
