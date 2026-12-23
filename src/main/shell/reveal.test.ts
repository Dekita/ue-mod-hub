/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/shell/reveal.test.ts
* 
* Tests for mapping reveal targets to real file paths in the main process.
* 
*/
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AppError } from '@shared/errors';
import type { GamePaths, ResolvedGame } from '../core';
import { planReveal } from './reveal';

const root = join('C:', 'Games', 'Palworld');
const paths = {
    root,
    pakMods: join(root, 'Pal', 'Content', 'Paks', '~mods'),
    ue4ssRoot: join(root, 'Pal', 'Binaries', 'Win64', 'ue4ss'),
} as GamePaths;
const game = { id: 'palworld.steam.game', paths } as ResolvedGame;

function deps(existing: string[]) {
    const set = new Set(existing);
    return {
        logFile: join('C:', 'data', 'app.log'),
        cacheDir: () => join('C:', 'cache'),
        gameConfigsDir: join('C:', 'data', 'games'),
        resolveGame: async (id: string) => {
            if (id !== game.id) throw new AppError('GAME_NOT_FOUND', 'nope');
            return game;
        },
        exists: (p: string) => set.has(p),
        ensureDir: () => undefined,
    };
}

describe('planReveal', () => {
    it('maps targets to real paths', async () => {
        const d = deps([join('C:', 'data', 'app.log'), root, paths.pakMods, paths.ue4ssRoot]);
        expect(await planReveal({ kind: 'appLog' }, d)).toEqual({ mode: 'file', path: d.logFile });
        expect(await planReveal({ kind: 'cache' }, d)).toEqual({ mode: 'folder', path: join('C:', 'cache') });
        expect(await planReveal({ kind: 'gameConfigs' }, d)).toEqual({ mode: 'folder', path: join('C:', 'data', 'games') });
        expect(await planReveal({ kind: 'game', gameId: game.id }, d)).toEqual({ mode: 'folder', path: root });
        expect(await planReveal({ kind: 'pakMods', gameId: game.id }, d)).toEqual({ mode: 'folder', path: paths.pakMods });
        expect(await planReveal({ kind: 'ue4ss', gameId: game.id }, d)).toEqual({ mode: 'folder', path: paths.ue4ssRoot });
    });

    it('falls back to the nearest existing folder inside the game, never above it', async () => {
        const paks = join(root, 'Pal', 'Content', 'Paks');
        expect(await planReveal({ kind: 'pakMods', gameId: game.id }, deps([root, paks]))).toEqual({ mode: 'folder', path: paks });
        expect(await planReveal({ kind: 'ue4ss', gameId: game.id }, deps([root]))).toEqual({ mode: 'folder', path: root });
        await expect(planReveal({ kind: 'game', gameId: game.id }, deps([]))).rejects.toThrow(/does not exist/);
    });

    it('propagates unknown games and a missing log', async () => {
        await expect(planReveal({ kind: 'game', gameId: 'other' }, deps([]))).rejects.toMatchObject({ code: 'GAME_NOT_FOUND' });
        await expect(planReveal({ kind: 'appLog' }, deps([]))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
});
