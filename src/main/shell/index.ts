import { BrowserWindow, app } from 'electron';
import { join } from 'node:path';
import type { Core } from '../core';
import type { IpcRouter } from '../ipc';
import { openExternalSafe, rendererUrl } from '../base/security';

export interface ShellOptions {
    devServerUrl: string | undefined;
    preloadPath: string;
}

let mainWindow: BrowserWindow | null = null;

export function getMainWindow(): BrowserWindow | null {
    return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
}

function createMainWindow(core: Core, options: ShellOptions): BrowserWindow {
    const window = new BrowserWindow({
        width: 1280,
        height: 830,
        minWidth: 960,
        minHeight: 600,
        show: false,
        frame: false,
        backgroundColor: '#111318',
        icon: join(core.paths.resourcesDir, 'images', 'icon.png'),
        webPreferences: {
            preload: options.preloadPath,
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false,
            webSecurity: true,
            spellcheck: false,
        },
    });
    window.setMenu(null);
    window.once('ready-to-show', () => window.show());
    const emitMaximized = (): void => core.events.emit('window.maximized', { maximized: window.isMaximized() });
    window.on('maximize', emitMaximized);
    window.on('unmaximize', emitMaximized);
    window.on('closed', () => {
        if (mainWindow === window) mainWindow = null;
    });
    void window.loadURL(rendererUrl(options.devServerUrl));
    return window;
}

/**
 * App shell: main window, tray, single-instance + deep links, auto-update, Discord presence.
 * Called once after every service exists and IPC is attached.
 */
export function startShell(core: Core, options: ShellOptions): void {
    mainWindow = createMainWindow(core, options);
    app.on('activate', () => {
        if (!getMainWindow()) mainWindow = createMainWindow(core, options);
    });
    app.on('window-all-closed', () => {
        if (process.platform !== 'darwin') app.quit();
    });
}

/** Handlers: app.*, jobs.*, updater.* */
export function registerShellHandlers(ipc: IpcRouter, core: Core): void {
    ipc.handle('app.getInfo', () => ({
        name: app.getName(),
        version: app.getVersion(),
        platform: process.platform,
        isPackaged: app.isPackaged,
        systemLocale: app.getLocale(),
    }));
    ipc.handle('app.window', ({ action }, ctx) => {
        const window = ctx.window;
        if (!window) return { maximized: false };
        if (action === 'minimize') window.minimize();
        else if (action === 'close') window.close();
        else if (window.isMaximized()) window.unmaximize();
        else window.maximize();
        return { maximized: window.isMaximized() };
    });
    ipc.handle('app.openExternal', ({ url }) => openExternalSafe(url));
    ipc.handle('jobs.list', () => core.jobs.list());
    ipc.handle('jobs.cancel', ({ jobId }) => core.jobs.cancel(jobId));
    ipc.handle('jobs.dismiss', ({ jobId }) => core.jobs.dismiss(jobId));
}
