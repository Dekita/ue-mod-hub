/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/context.test.ts
*
* Tests for the mods game context: when DNA mod folders are recognised.
*
*/
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ResolvedGame } from '../core';
import { nullLogger } from '../base/logger';
import { GAME_CATALOG } from '../games/testing/builtin-catalog';
import { createFakeCore, makeTempDir, writeTree } from '../testing/fake-core';
import { resolvedGame } from '../modloader/testing/fixtures';
import { createModsContext, gameContextFor } from './context';

let temp: { dir: string; cleanup: () => void };
let game: ResolvedGame;
let root: string;

beforeEach(async () => {
    temp = makeTempDir('mods-context');
    root = join(temp.dir, 'StellarBlade');
    writeTree(root, { 'SB.exe': '', 'SB/Binaries/Win64/SB-Win64-Shipping.exe': 'game', 'SB/Content/Paks/pakchunk0.pak': '' });
    const definition = GAME_CATALOG.find((g) => g.key === 'stellar-blade')!;
    // The built-in config switches DNA off (enabled: false), so it is not among the offered loaders.
    game = await resolvedGame(definition, 'game', 'steam', root);
});
afterEach(() => temp.cleanup());

describe('DNA mod folders', () => {
    it('are recognised when DNA is offered or found installed, not otherwise', () => {
        expect(game.modloaderSpecs.some((s) => s.kind === 'dna')).toBe(false);
        expect(gameContextFor(game, nullLogger).layout.dnaSupported).toBe(false);
        expect(gameContextFor(game, nullLogger, { dnaInstalled: true }).layout.dnaSupported).toBe(true);
    });

    it('count a DNA installed by hand when the game context is resolved', async () => {
        const fake = createFakeCore(temp.dir);
        fake.core.games = { ...fake.core.games, resolve: async () => game };
        const mods = createModsContext(fake.core);
        expect((await mods.resolveGame(game.id)).ctx.layout.dnaSupported).toBe(false);

        writeTree(join(root, 'SB'), { 'DNA/DNA.dll': 'by hand' });
        expect((await mods.resolveGame(game.id)).ctx.layout.dnaSupported).toBe(true);
    });
});
