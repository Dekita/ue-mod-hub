/** mods.* IPC handlers. The only file of this module that touches Electron (dialogs). */
import { dialog } from 'electron';
import type { BrowserWindow, OpenDialogOptions, SaveDialogOptions } from 'electron';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { AppError } from '@shared/errors';
import type { Core } from '../core';
import type { IpcRouter } from '../ipc';
import type { FullModsService } from './service';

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
    if (info.size > MAX_LIST_FILE_BYTES) throw new AppError('INVALID_ARGS', 'That file is too large to be a mod list');
    return readFile(path, 'utf8');
}

export function registerHandlers(ipc: IpcRouter, _core: Core, mods: FullModsService): void {
    ipc.handle('mods.list', ({ gameId }) => mods.list(gameId));
    ipc.handle('mods.installNexus', (args) => mods.installNexus(args));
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
    ipc.handle('mods.verify', ({ gameId, modKey }) => mods.verify(gameId, modKey));
    ipc.handle('mods.repair', ({ gameId, modKey }) => mods.repair(gameId, modKey));
    ipc.handle('mods.checkUpdates', ({ gameId }) => mods.checkUpdates(gameId));
    ipc.handle('mods.exportList', ({ gameId }) => mods.exportList(gameId));
    ipc.handle('mods.saveListToFile', async ({ gameId }, ctx) => {
        const { json } = await mods.exportList(gameId);
        const path = await pickSavePath(ctx.window, {
            title: 'Save mod list',
            defaultPath: `${await mods.gameKeyOf(gameId)}-modlist.json`,
            filters: [{ name: 'Mod list', extensions: ['json'] }],
        });
        if (!path) return false;
        await writeFile(path, json, 'utf8');
        return true;
    });
    ipc.handle('mods.planList', async ({ gameId, source }, ctx) => {
        switch (source.kind) {
            case 'json':
                return mods.planFromText(gameId, source.json, 'Pasted mod list');
            case 'file': {
                const path = await pickFile(ctx.window, {
                    title: 'Open mod list',
                    properties: ['openFile'],
                    filters: [{ name: 'Mod list', extensions: ['json'] }],
                });
                if (!path) return null;
                return mods.planFromText(gameId, await readListFile(path), basename(path));
            }
            case 'server':
                return mods.planFromServer(gameId, source.serverId, source.includeOptional ?? false);
        }
    });
    ipc.handle('mods.applyPlan', (args) => mods.applyPlan(args));
    ipc.handle('mods.cacheList', () => mods.cacheList());
    ipc.handle('mods.cacheDelete', ({ archiveId }) => mods.cacheDelete(archiveId));
    ipc.handle('mods.cacheClearUnused', () => mods.cacheClearUnused());
}
