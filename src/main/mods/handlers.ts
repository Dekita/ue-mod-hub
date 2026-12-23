/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/handlers.ts
* 
* Registers the mods.* IPC handlers, the only part of the mods module that touches Electron dialogs.
* 
* mods.* IPC handlers. The only file of this module that touches Electron (dialogs).
* 
*/
import { dialog } from 'electron';
import type { BrowserWindow, OpenDialogOptions, SaveDialogOptions } from 'electron';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { AppError } from '@shared/errors';
import type { IpcRouter } from '../ipc';
import type { FullModsService } from './service';
import { collectionFileName } from './lists/collection';

const MAX_LIST_FILE_BYTES = 2_000_000;

async function pickFile(window: BrowserWindow | null, options: OpenDialogOptions): Promise<string | null> {
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
    return result.canceled ? null : (result.filePaths[0] ?? null);
}

async function pickSavePath(window: BrowserWindow | null, options: SaveDialogOptions): Promise<string | null> {
    const result = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options);
    return result.canceled || !result.filePath ? null : result.filePath;
}

async function readListFile(path: string): Promise<string> {
    const info = await stat(path);
    if (!info.isFile()) throw new AppError('INVALID_ARGS', 'That is not a file');
    if (info.size > MAX_LIST_FILE_BYTES) throw new AppError('INVALID_ARGS', 'That file is too large to be a collection');
    return readFile(path, 'utf8');
}

export function registerHandlers(ipc: IpcRouter, mods: FullModsService): void {
    ipc.handle('mods.list', ({ gameId }) => mods.list(gameId));
    ipc.handle('mods.installNexus', (args) => mods.installNexus(args));
    ipc.handle('nxm.inspectGameConfig', ({ token }) => mods.inspectGameConfigNxm(token));
    ipc.handle('nxm.installGameConfig', ({ token, replace }) => mods.installGameConfigNxm(token, replace));
    ipc.handle('nxm.discardGameConfig', ({ token }) => mods.discardGameConfigNxm(token));
    ipc.handle('mods.pickLocalArchive', (_args, ctx) =>
        pickFile(ctx.window, {
            title: 'Choose a mod archive',
            properties: ['openFile'],
            filters: [{ name: 'Mod archives', extensions: ['zip', '7z', 'rar'] }],
        }),
    );
    ipc.handle('mods.previewLocal', (args) => mods.previewLocal(args));
    ipc.handle('mods.installLocal', (args) => mods.installLocal(args));
    ipc.handle('mods.uninstall', ({ gameId, modKey }) => mods.uninstall(gameId, modKey));
    ipc.handle('mods.setEnabled', ({ gameId, modKey, enabled }) => mods.setEnabled(gameId, modKey, enabled));
    ipc.handle('mods.setAllEnabled', ({ gameId, enabled }) => mods.setAllEnabled(gameId, enabled));
    ipc.handle('mods.collections', ({ gameId }) => mods.collections.list(gameId));
    ipc.handle('mods.saveCollection', ({ gameId, info }) => mods.collections.save(gameId, info));
    ipc.handle('mods.updateCollection', ({ gameId, name }) => mods.collections.update(gameId, name));
    ipc.handle('mods.deleteCollection', ({ gameId, name }) => mods.collections.remove(gameId, name));
    ipc.handle('mods.switchCollection', ({ gameId, name }) => mods.switchCollection(gameId, name));
    ipc.handle('mods.verify', ({ gameId, modKey }) => mods.verify(gameId, modKey));
    ipc.handle('mods.repair', ({ gameId, modKey }) => mods.repair(gameId, modKey));
    ipc.handle('mods.checkUpdates', ({ gameId }) => mods.checkUpdates(gameId));
    ipc.handle('mods.requirements', ({ gameId, modId, refresh }) => mods.requirements(gameId, modId, refresh));
    ipc.handle('mods.missingRequirements', ({ gameId }) => mods.missingRequirements(gameId));
    ipc.handle('mods.exportCollection', async ({ gameId, name }) => ({ json: (await mods.exportCollection(gameId, name)).json }));
    ipc.handle('mods.publishPreview', ({ gameId, name }) => mods.publishPreview(gameId, name));
    ipc.handle('mods.publishCollection', ({ gameId, name }) => mods.publishCollection(gameId, name));
    ipc.handle('mods.saveCollectionToFile', async ({ gameId, name }, ctx) => {
        const collection = await mods.exportCollection(gameId, name);
        const path = await pickSavePath(ctx.window, {
            title: 'Save collection',
            defaultPath: collectionFileName(collection.name, `${await mods.gameKeyOf(gameId)}-collection`),
            filters: [{ name: 'Collection', extensions: ['json'] }],
        });
        if (!path) return false;
        await writeFile(path, collection.json, 'utf8');
        return true;
    });
    ipc.handle('mods.planCollection', async ({ gameId, source }, ctx) => {
        switch (source.kind) {
            case 'json':
                return mods.planFromText(gameId, source.json, 'Pasted collection');
            case 'nexus':
                return mods.planFromNexus(gameId, source.slug, source.revision);
            case 'file': {
                const path = await pickFile(ctx.window, {
                    title: 'Open collection',
                    properties: ['openFile'],
                    filters: [{ name: 'Collection', extensions: ['json'] }],
                });
                if (!path) return null;
                // A list without a name of its own is called after its file.
                return mods.planFromText(gameId, await readListFile(path), basename(path, extname(path)) || basename(path));
            }
        }
    });
    ipc.handle('mods.applyPlan', (args) => mods.applyPlan(args));
    ipc.handle('mods.watchPlan', ({ planId }) => mods.watchPlan(planId));
    ipc.handle('mods.unwatchPlan', ({ planId }) => mods.unwatchPlan(planId));
    ipc.handle('mods.cacheList', () => mods.cacheList());
    ipc.handle('mods.cacheDelete', ({ archiveId }) => mods.cacheDelete(archiveId));
    ipc.handle('mods.cacheClearUnused', (args) => mods.cacheClearUnused(args?.gameKey));
}
