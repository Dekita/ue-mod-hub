/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/modloader/index.ts
* 
* Creates the modloader service and exports its IPC handler registration.
* 
*/
import { createModloaderManager } from './service';
import type { ModloaderCore, ModloaderManager } from './service';

export { registerModloaderHandlers } from './handlers';

export type { ModloaderManager } from './service';

/** The full manager: `core.modloader` is its small side, the modloader handlers use the rest. */
export function createModloaderService(core: ModloaderCore): ModloaderManager {
    return createModloaderManager(core);
}
