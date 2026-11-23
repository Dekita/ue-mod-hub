import { dialog } from 'electron';
import type { Core } from '../core';
import type { IpcRouter } from '../ipc';
import { gamesManagerOf } from './registry';

/** Handlers: games.* */
export function registerGamesHandlers(ipc: IpcRouter, core: Core): void {
    const games = () => gamesManagerOf(core);

    ipc.handle('games.catalog', () => games().catalog());
    ipc.handle('games.list', () => games().list());
    ipc.handle('games.reloadCatalog', () => games().reloadCatalog());
    ipc.handle('games.detect', () => games().detect());
    ipc.handle('games.add', ({ path, custom }) => games().add({ path, custom }));
    ipc.handle('games.pickAndAdd', async (_args, ctx) => {
        const options = { title: 'Select the game install folder', properties: ['openDirectory' as const] };
        const result = ctx.window ? await dialog.showOpenDialog(ctx.window, options) : await dialog.showOpenDialog(options);
        const path = result.filePaths[0];
        if (result.canceled || !path) return null;
        return games().add({ path });
    });
    ipc.handle('games.remove', ({ gameId }) => games().remove(gameId));
    ipc.handle('games.setActive', ({ gameId }) => games().setActive(gameId));
    ipc.handle('games.launch', ({ gameId, vanilla }) => games().launch(gameId, { vanilla: vanilla ?? false }));
}
