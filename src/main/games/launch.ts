import { readdir } from 'node:fs/promises';
import { basename } from 'node:path';
import { AppError } from '@shared/errors';
import type { ResolvedGame } from '../core';

export type LaunchPlan = { kind: 'store'; url: string } | { kind: 'exe'; exe: string; cwd: string };

/** Store launch uses the resolved target's own app id, so a server variant never starts the client. */
export function launchPlan(game: ResolvedGame): LaunchPlan {
    const { target, platform } = game;
    if (target.launchViaStore && platform === 'steam' && target.appId) {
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
