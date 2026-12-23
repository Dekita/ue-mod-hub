/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/shell/reveal.ts
* 
* Maps a reveal target to a real path in main, never trusting a path from the renderer.
* 
* Maps a RevealTarget to a real path in main. Electron-free; the renderer never supplies a path.
* 
*/
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, relative } from 'node:path';
import { AppError } from '@shared/errors';
import type { RevealTarget } from '@shared/types';
import { leavesBase } from '../base/fs-paths';
import type { ResolvedGame } from '../core';

export interface RevealPlan {
    /** 'file': select the file in its folder; 'folder': open the folder. */
    mode: 'file' | 'folder';
    path: string;
}

export interface RevealDeps {
    logFile: string;
    cacheDir: () => string;
    /** The user's game-configs folder. */
    gameConfigsDir: string;
    resolveGame: (gameId: string) => Promise<ResolvedGame>;
    exists?: (path: string) => boolean;
    ensureDir?: (path: string) => void;
}

/** Nearest existing folder from `path` up to (and including) `root`; never leaves `root`. */
function nearestExisting(path: string, root: string, exists: (p: string) => boolean): string {
    let current = path;
    for (let i = 0; i < 16; i++) {
        if (exists(current)) return current;
        const rel = relative(root, current);
        if (rel === '' || leavesBase(rel)) break;
        current = dirname(current);
    }
    if (exists(root)) return root;
    throw new AppError('NOT_FOUND', 'That folder does not exist');
}

export async function planReveal(target: RevealTarget, deps: RevealDeps): Promise<RevealPlan> {
    const exists = deps.exists ?? existsSync;
    switch (target.kind) {
        case 'appLog':
            if (!exists(deps.logFile)) throw new AppError('NOT_FOUND', 'The app log does not exist yet');
            return { mode: 'file', path: deps.logFile };
        case 'cache':
        case 'gameConfigs': {
            const dir = target.kind === 'cache' ? deps.cacheDir() : deps.gameConfigsDir;
            (deps.ensureDir ?? ((p: string) => mkdirSync(p, { recursive: true })))(dir);
            return { mode: 'folder', path: dir };
        }
        case 'game':
        case 'pakMods':
        case 'ue4ss':
        case 'dna': {
            const game = await deps.resolveGame(target.gameId);
            const root = game.paths.root;
            const wanted =
                target.kind === 'game' ? root : target.kind === 'pakMods' ? game.paths.pakMods : target.kind === 'dna' ? game.paths.dnaRoot : game.paths.ue4ssRoot;
            return { mode: 'folder', path: nearestExisting(wanted, root, exists) };
        }
    }
}
