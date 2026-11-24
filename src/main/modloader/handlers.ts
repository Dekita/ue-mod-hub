import type { Core } from '../core';
import type { IpcRouter } from '../ipc';
import { modloaderManagerOf } from './registry';

/** Handlers: modloader.* */
export function registerModloaderHandlers(ipc: IpcRouter, core: Core): void {
    const modloader = () => modloaderManagerOf(core);

    ipc.handle('modloader.install', async ({ gameId, kind, nxmToken }) => (await modloader().install(gameId, kind, nxmToken)).ref);
    ipc.handle('modloader.uninstall', ({ gameId, kind }) => modloader().uninstall(gameId, kind));
    ipc.handle('modloader.getSettings', ({ gameId }) => modloader().getSettings(gameId));
    ipc.handle('modloader.setSettings', ({ gameId, values }) => modloader().setSettings(gameId, values));
}
