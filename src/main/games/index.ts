/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/index.ts
* 
* Creates the games service, wires its dependencies and exports the games module's public pieces.
* 
*/
import { join } from 'node:path';
import type { Core } from '../core';
import { openExternalSafe, openSteamLaunch } from '../base/security';
import { CONFIG_INDEX_URL } from '../base/endpoints';
import { createAvailableConfigs } from './available';
import { createConfigIndex } from './catalog/config-index';
import { existsSync } from 'node:fs';
import { readLegacyStore } from '../settings/legacy-store';
import { seedUserConfigsDir } from './catalog/loader';
import { SHIPPED_STATE_FILE, syncBuiltinConfigs } from './catalog/user-configs';
import { gamesStateFile, managedGameKeys } from './state';
import { createCatalogStore } from './catalog/store';
import { detectInstalledGames } from './detect';
import { runningImageNames, spawnDetached } from './process';
import { createGamesManager } from './service';
import type { GamesCore, GamesManager } from './service';

export { registerGamesHandlers } from './handlers';
export { serveGameArt } from './catalog/art-route';
export type { GamesManager } from './service';

/**
 * The configs shipped with the app, plus the README copied into the user's folder:
 * <resources>/games (packaged: process.resourcesPath/games, dev: <repo>/resources/games). Games are
 * not loaded from here: the configs are copied into the user's folder for people updating, and a
 * copy the user has not edited follows the shipped one from then on (syncBuiltinConfigs).
 */
export function builtinGamesDir(core: Pick<Core, 'paths'>): string {
    return join(core.paths.resourcesDir, 'games');
}

/** The full manager: `core.games` is its small side, the games handlers and the art route use the rest. */
export function createGamesService(core: GamesCore): GamesManager {
    const log = core.logger.child('games');
    const builtinRoot = builtinGamesDir(core);
    seedUserConfigsDir(builtinRoot, core.paths.gameConfigsDir);
    // Someone updating has a games list (this app's, or the previous app's store); a fresh install has neither.
    const legacyStore = (): Record<string, unknown> | null => readLegacyStore(core.paths.userData, '[dek.ue.appdata]');
    const isUpdate = existsSync(gamesStateFile(core.paths.stateDir)) || legacyStore() !== null;
    // Only the configs of games they manage are copied for someone updating.
    const managed = isUpdate ? managedGameKeys(core.paths.stateDir, legacyStore) : null;
    const synced = syncBuiltinConfigs(builtinRoot, core.paths.gameConfigsDir, isUpdate, join(core.paths.stateDir, SHIPPED_STATE_FILE), managed);
    if (synced.copied.length > 0) log.info(`installed ${synced.copied.length} game config(s) shipped with the app: ${synced.copied.join(', ')}`);
    if (synced.updated.length > 0) log.info(`updated ${synced.updated.length} game config(s) to the version shipped with the app: ${synced.updated.join(', ')}`);
    if (synced.kept.length > 0) log.info(`left ${synced.kept.length} game config(s) that differ from the shipped ones as they are: ${synced.kept.join(', ')}`);
    if (synced.failed.length > 0) log.warn(`could not update ${synced.failed.length} game config(s), trying again on the next start: ${synced.failed.join(', ')}`);
    const manager = createGamesManager(core, {
        openExternal: openSteamLaunch,
        spawnExe: spawnDetached,
        runningImages: () => runningImageNames(),
        detect: (catalog) => detectInstalledGames(catalog, log),
        catalog: createCatalogStore(core.paths.gameConfigsDir, log.child('catalog')),
    });
    const index = createConfigIndex({
        resourcesDir: core.paths.resourcesDir,
        stateDir: core.paths.stateDir,
        url: CONFIG_INDEX_URL,
        fetchText: (url, options) => core.downloads.text(url, options),
        logger: log.child('config-index'),
    });
    manager.available = createAvailableConfigs(core, {
        index,
        configs: manager.configs,
        installedKeys: () => new Set(manager.catalog().map((game) => game.key)),
        openExternal: openExternalSafe,
    });
    return manager;
}
