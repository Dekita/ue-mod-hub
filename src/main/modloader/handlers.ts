import type { Core } from '../core';
import type { IpcRouter } from '../ipc';
import { modloaderManagerOf } from './registry';

/** Handlers: modloader.* */
export function registerModloaderHandlers(ipc: IpcRouter, core: Core): void {
    const modloader = () => modloaderManagerOf(core);

    ipc.handle('modloader.install', async ({ gameId }) => (await modloader().install(gameId)).ref);
    ipc.handle('modloader.uninstall', ({ gameId }) => modloader().uninstall(gameId));
    ipc.handle('modloader.getSettings', ({ gameId }) => modloader().getSettings(gameId));
    ipc.handle('modloader.setSettings', ({ gameId, values }) => modloader().setSettings(gameId, values));
}
