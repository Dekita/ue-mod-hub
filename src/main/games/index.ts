import { join } from 'node:path';
import type { Core, GamesService } from '../core';
import { openExternalSafe } from '../base/security';
import { seedUserConfigsDir } from './catalog/loader';
import { createCatalogStore } from './catalog/store';
import { detectInstalledGames } from './detect';
import { runningImageNames, spawnDetached } from './process';
import { setGamesManager } from './registry';
import { createGamesManager } from './service';

export { registerGamesHandlers } from './handlers';
export { serveGameArt } from './catalog/art-route';
export { gamesManagerOf } from './registry';

/** Built-in game folders: <resources>/games (packaged: process.resourcesPath/games, dev: <repo>/resources/games). */
export function builtinGamesDir(core: Core): string {
    return join(core.paths.resourcesDir, 'games');
}

export function createGamesService(core: Core): GamesService {
    const log = core.logger.child('games');
    const builtinRoot = builtinGamesDir(core);
    seedUserConfigsDir(builtinRoot, core.paths.gameConfigsDir);
    const manager = createGamesManager(core, {
        openExternal: openExternalSafe,
        spawnExe: spawnDetached,
        runningImages: () => runningImageNames(),
        detect: (catalog) => detectInstalledGames(catalog, log),
        catalog: createCatalogStore({ builtinRoot, userRoot: core.paths.gameConfigsDir }, log.child('catalog')),
    });
    setGamesManager(core, manager);
    return manager;
}
