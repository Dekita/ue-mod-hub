import type { Core } from '../core';
import type { GamesManager } from './service';

const managers = new WeakMap<Core, GamesManager>();

export function setGamesManager(core: Core, manager: GamesManager): void {
    managers.set(core, manager);
}

/** The full manager behind `core.games` (handlers need commands that are not on GamesService). */
export function gamesManagerOf(core: Core): GamesManager {
    const manager = managers.get(core);
    if (!manager) throw new Error('games service has not been created for this core');
    return manager;
}
