import type { Core, GamesService } from '../core';
import { openExternalSafe } from '../base/security';
import { detectInstalledGames } from './detect';
import { runningImageNames, spawnDetached } from './process';
import { setGamesManager } from './registry';
import { createGamesManager } from './service';

export { registerGamesHandlers } from './handlers';

export function createGamesService(core: Core): GamesService {
    const manager = createGamesManager(core, {
        openExternal: openExternalSafe,
        spawnExe: spawnDetached,
        runningImages: () => runningImageNames(),
        detect: (catalog) => detectInstalledGames(catalog, core.logger.child('games')),
    });
    setGamesManager(core, manager);
    return manager;
}
