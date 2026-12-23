/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/index.ts
* 
* Creates the mods service for a core container and registers its IPC handlers.
* 
*/
import type { IpcRouter } from '../ipc';
import type { ModsCore } from './context';
import { registerHandlers } from './handlers';
import { createFullModsService } from './service';
import type { FullModsService } from './service';

export type { FullModsService } from './service';

/** The full service: `core.mods` is its small side, the mods handlers use the rest. */
export function createModsService(core: ModsCore): FullModsService {
    const service = createFullModsService(core);
    // After the other services exist (it reads the game catalog and the managed games).
    setImmediate(() => void service.migrateLegacyDownloads().catch((error: unknown) => core.logger.child('mods').warn('could not move the old app downloads', error)));
    return service;
}

/** Takes the one service that was created: a second instance would have its own locks and plans. */
export function registerModsHandlers(ipc: IpcRouter, service: FullModsService): void {
    registerHandlers(ipc, service);
}
