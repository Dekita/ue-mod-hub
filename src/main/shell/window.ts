/** Main window creation: frameless, persisted bounds, start-minimized, devtools, dev shortcuts. */
import { BrowserWindow, app, screen } from 'electron';
import type { Core } from '../core';
import { rendererUrl } from '../base/security';
import type { SettingsStore } from '../settings';
import type { TrayController } from './tray';
import { loadAppIcon } from './tray';
import { restoreBounds } from './window-state';

export interface ShellOptions {
    devServerUrl: string | undefined;
    preloadPath: string;
}

export const WINDOW_LIMITS = { defaultWidth: 1280, defaultHeight: 830, minWidth: 960, minHeight: 600 };

export interface MainWindowDeps {
    core: Core;
    options: ShellOptions;
    store: SettingsStore | null;
    tray: TrayController;
    /** False for windows re-created later (macOS activate): never start those minimized. */
    initial: boolean;
}

export function openDevtools(window: BrowserWindow): void {
    if (!window.webContents.isDevToolsOpened()) window.webContents.openDevTools({ mode: 'detach' });
}

export function createMainWindow(deps: MainWindowDeps): BrowserWindow {
    const { core, options, store, tray } = deps;
    const workAreas = screen.getAllDisplays().map((display) => display.workArea);
    const bounds = restoreBounds(store?.windowState ?? null, workAreas, WINDOW_LIMITS);

    const window = new BrowserWindow({
        ...(bounds.x !== undefined && bounds.y !== undefined ? { x: bounds.x, y: bounds.y } : {}),
        width: bounds.width,
        height: bounds.height,
        minWidth: WINDOW_LIMITS.minWidth,
        minHeight: WINDOW_LIMITS.minHeight,
        show: false,
        frame: false,
        backgroundColor: '#111318',
        icon: loadAppIcon(core.paths.resourcesDir),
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

    window.once('ready-to-show', () => {
        const settings = core.settings.get();
        if (bounds.maximized) window.maximize();
        if (deps.initial && settings.startup.startMinimized) {
            if (settings.startup.minimizeToTray) tray.hideToTray(window);
            else window.minimize();
        } else {
            window.show();
        }
        if (settings.devtools) openDevtools(window);
    });

    const emitMaximized = (): void => core.events.emit('window.maximized', { maximized: window.isMaximized() });
    window.on('maximize', emitMaximized);
    window.on('unmaximize', emitMaximized);

    window.on('minimize', () => {
        if (core.settings.get().startup.minimizeToTray) tray.hideToTray(window);
    });

    window.on('close', () => {
        if (!store) return;
        const normal = window.getNormalBounds();
        store.setWindowState({
            x: normal.x,
            y: normal.y,
            width: normal.width,
            height: normal.height,
            maximized: window.isMaximized(),
        });
    });

    if (!app.isPackaged) {
        window.webContents.on('before-input-event', (event, input) => {
            if (input.type !== 'keyDown') return;
            if (input.key === 'F12') {
                window.webContents.toggleDevTools();
                event.preventDefault();
            } else if ((input.control || input.meta) && input.key.toLowerCase() === 'r' && !input.alt) {
                window.webContents.reload();
                event.preventDefault();
            }
        });
    }

    void window.loadURL(rendererUrl(options.devServerUrl)).catch((error: unknown) => core.logger.error('main window failed to load', error));
    return window;
}
