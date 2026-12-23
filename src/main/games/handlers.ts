/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/handlers.ts
* 
* Registers the games.* IPC handlers that forward to the games service.
* 
*/
import { dialog } from 'electron';
import type { BrowserWindow, OpenDialogOptions, SaveDialogOptions } from 'electron';
import type { IpcRouter } from '../ipc';
import type { GamesManager } from './service';

/** Handlers: games.* */
export function registerGamesHandlers(ipc: IpcRouter, manager: GamesManager): void {
    const games = () => manager;

    ipc.handle('games.catalog', () => games().catalog());
    ipc.handle('games.list', () => games().list());
    ipc.handle('games.reloadCatalog', () => games().reloadCatalog());
    ipc.handle('games.detect', () => games().detect());
    ipc.handle('games.add', ({ path }) => games().add({ path }));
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

    const open = async (window: BrowserWindow | null | undefined, options: OpenDialogOptions): Promise<string | null> => {
        const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
        return result.canceled ? null : (result.filePaths[0] ?? null);
    };
    const save = async (window: BrowserWindow | null | undefined, options: SaveDialogOptions): Promise<string | null> => {
        const result = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options);
        return result.canceled ? null : (result.filePath ?? null);
    };
    const configs = () => games().configs;

    ipc.handle('gameConfigs.pickFolder', async (_args, ctx) => {
        const path = await open(ctx.window, { title: 'Select the game install folder', properties: ['openDirectory'] });
        return path ? configs().fromFolder(path) : null;
    });
    ipc.handle('gameConfigs.get', ({ key }) => configs().get(key));
    ipc.handle('gameConfigs.save', ({ key, draft, addPath }) => configs().save(key, draft, addPath));
    ipc.handle('gameConfigs.pickImage', async ({ key, kind }, ctx) => {
        const path = await open(ctx.window, { title: kind === 'card' ? 'Pick the card picture' : 'Pick a background picture', properties: ['openFile'], filters: [{ name: 'Pictures', extensions: ['webp', 'png', 'jpg', 'jpeg'] }] });
        return path ? configs().addImage(key, path, kind) : null;
    });
    ipc.handle('gameConfigs.removeImage', ({ key, fileName }) => configs().removeImage(key, fileName));
    ipc.handle('gameConfigs.pickArchive', async (_args, ctx) => {
        const path = await open(ctx.window, { title: 'Pick a game config archive', properties: ['openFile'], filters: [{ name: 'Game config', extensions: ['zip', '7z', 'rar'] }] });
        return path ? configs().inspectArchive(path) : null;
    });
    ipc.handle('gameConfigs.inspectArchive', ({ path }) => configs().inspectArchive(path));
    ipc.handle('gameConfigs.archiveKind', ({ path }) => configs().archiveKind(path));
    ipc.handle('gameConfigs.importArchive', ({ path, replace }) => configs().importArchive(path, replace));
    ipc.handle('gameConfigs.export', async ({ key }, ctx) => {
        const path = await save(ctx.window, { title: 'Export game config', defaultPath: `${key}.zip`, filters: [{ name: 'Zip', extensions: ['zip'] }] });
        if (!path) return null;
        await configs().exportTo(key, path);
        return path;
    });
    ipc.handle('gameConfigs.remove', ({ key }) => configs().remove(key));
    ipc.handle('gameConfigs.available', ({ refresh }) => games().available.list({ refresh: refresh ?? false }));
    ipc.handle('gameConfigs.getAvailable', ({ key }) => games().available.get(key));
    ipc.handle('gameConfigs.installAvailable', ({ key, replace }) => games().available.install(key, replace));
    ipc.handle('gameConfigs.discardAvailable', ({ key }) => games().available.discard(key));
}
