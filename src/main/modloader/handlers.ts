/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/modloader/handlers.ts
* 
* Registers the modloader.* IPC handlers that forward to the modloader service.
* 
*/
import type { IpcRouter } from '../ipc';
import type { ModloaderManager } from './service';

/** Handlers: modloader.* */
export function registerModloaderHandlers(ipc: IpcRouter, manager: ModloaderManager): void {
    const modloader = () => manager;

    ipc.handle('modloader.install', async ({ gameId, kind, nxmToken, part }) => (await modloader().install(gameId, kind, nxmToken, part)).ref);
    ipc.handle('modloader.installFile', async ({ gameId, kind, archivePath, part }) => (await modloader().installFile(gameId, kind, archivePath, part)).ref);
    ipc.handle('modloader.uninstall', ({ gameId, kind }) => modloader().uninstall(gameId, kind));
    ipc.handle('modloader.checkUpdates', ({ gameId }) => modloader().checkUpdates(gameId));
    ipc.handle('modloader.getSettings', ({ gameId }) => modloader().getSettings(gameId));
    ipc.handle('modloader.setSettings', ({ gameId, values }) => modloader().setSettings(gameId, values));
}
