/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/launch.ts
* 
* Decides whether a game starts through a store link or by running its executable.
* 
*/
import { readdir } from 'node:fs/promises';
import { basename } from 'node:path';
import { AppError } from '@shared/errors';
import type { ResolvedGame } from '../core';

export type LaunchPlan = { kind: 'store'; url: string } | { kind: 'exe'; exe: string; cwd: string };

/**
 * Store launch uses the resolved target's own app id, so a server variant never starts the client.
 * On Linux the game is a Windows exe that only Steam (Proton) can run, so it always goes through Steam.
 */
export function launchPlan(game: ResolvedGame, os: NodeJS.Platform = process.platform): LaunchPlan {
    const { target, platform } = game;
    if (os === 'linux') {
        if (platform !== 'steam' || !target.appId) {
            throw new AppError('GAME_INVALID', `${game.name} can only be started from Steam on Linux. Add its Steam app id to the game config, or start it from Steam.`);
        }
    }
    if ((target.launchViaStore || os === 'linux') && platform === 'steam' && target.appId) {
        if (!/^\d+$/.test(target.appId)) throw new AppError('INTERNAL', `Invalid Steam app id for ${game.name}`);
        return { kind: 'store', url: `steam://rungameid/${target.appId}` };
    }
    return { kind: 'exe', exe: game.paths.exe, cwd: game.paths.root };
}

/**
 * Process names that mean "the game is running": the launcher exe plus every exe in the binaries
 * folder (Unreal launchers usually start `<Project>-Win64-Shipping.exe` and exit).
 */
export async function gameImageNames(game: ResolvedGame): Promise<string[]> {
    const names = new Set([basename(game.paths.exe).toLowerCase()]);
    try {
        for (const name of await readdir(game.paths.binaries)) {
            if (name.toLowerCase().endsWith('.exe')) names.add(name.toLowerCase());
        }
    } catch {
        // no binaries folder: the launcher exe alone
    }
    return [...names];
}
