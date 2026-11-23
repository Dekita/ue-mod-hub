import { app, net, shell } from 'electron';
import type { BrowserWindow } from 'electron';
import { AppError } from '@shared/errors';
import type { Settings } from '@shared/types';
import type { Core, Logger } from '../core';
import type { IpcRouter } from '../ipc';
import { openExternalSafe } from '../base/security';
import { getSettingsStore } from '../settings';
import { findNxmArg } from './deeplinks';
import { DiscordPresence } from './discord';
import type { PresenceGame } from './discord';
import { connectDiscord } from './discord-client';
import { planReveal } from './reveal';
import { TrayController, loadAppIcon } from './tray';
import { UpdaterController } from './updater';
import { createElectronUpdaterAdapter } from './updater-adapter';
import { createUserCounter } from './user-count';
import { createMainWindow, openDevtools } from './window';
import type { ShellOptions } from './window';

export type { ShellOptions } from './window';

let mainWindow: BrowserWindow | null = null;

export function getMainWindow(): BrowserWindow | null {
    return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
}

interface ShellRuntime {
    log: Logger;
    updater: UpdaterController;
    userCount: () => Promise<number | null>;
    tray: TrayController;
    presence: DiscordPresence;
}

let runtime: ShellRuntime | null = null;

/** Services that IPC handlers need before the window exists. Created once. */
function getRuntime(core: Core): ShellRuntime {
    if (runtime) return runtime;
    const log = core.logger.child('shell');
    const updaterLog = core.logger.child('updater');
    runtime = {
        log,
        updater: new UpdaterController({
            currentVersion: app.getVersion(),
            enabled: app.isPackaged,
            createAdapter: () => createElectronUpdaterAdapter(updaterLog),
            emit: (state) => core.events.emit('updater.changed', state),
            logger: updaterLog,
        }),
        userCount: createUserCounter({
            fetch: (url, init) => net.fetch(url, init),
            uuid: () => getSettingsStore()?.uuid ?? '',
            version: app.getVersion(),
        }),
        tray: new TrayController(() => loadAppIcon(core.paths.resourcesDir), app.getName(), () => app.quit()),
        presence: new DiscordPresence({
            connect: connectDiscord,
            resolveGame: () => presenceGame(core),
            logger: core.logger.child('discord'),
        }),
    };
    return runtime;
}

async function presenceGame(core: Core): Promise<PresenceGame | null> {
    const gameId = core.settings.get().activeGameId;
    if (!gameId) return null;
    try {
        const game = await core.games.resolve(gameId);
        return {
            name: game.definition.name || game.name,
            nexusSlug: game.definition.nexusSlug ?? game.nexusSlug,
            appNexusModId: game.definition.appNexusModId ?? null,
        };
    } catch {
        // invalid/unknown game, or games service unavailable: fall back to the list
    }
    try {
        const managed = (await core.games.list()).find((game) => game.id === gameId);
        if (managed) return { name: managed.name, nexusSlug: managed.nexusSlug, appNexusModId: managed.appNexusModId ?? null };
    } catch {
        // ignore
    }
    return null;
}

// ─────────────────────────── OS integration ───────────────────────────

function applyNxmProtocol(enabled: boolean, log: Logger): void {
    if (!app.isPackaged) return;
    try {
        if (enabled) {
            if (!app.setAsDefaultProtocolClient('nxm')) log.warn('could not register as the nxm:// handler');
        } else if (app.isDefaultProtocolClient('nxm')) {
            app.removeAsDefaultProtocolClient('nxm');
            log.info('released the nxm:// handler');
        }
    } catch (error) {
        log.warn('nxm protocol registration failed', error);
    }
}

function applyLaunchAtLogin(enabled: boolean, log: Logger): void {
    if (!app.isPackaged) return;
    try {
        if (app.getLoginItemSettings().openAtLogin !== enabled) app.setLoginItemSettings({ openAtLogin: enabled });
    } catch (error) {
        log.warn('could not change the launch-at-login setting', error);
    }
}

function forwardNxm(core: Core, url: string | null, log: Logger): void {
    if (!url) return;
    log.info('received nxm link');
    try {
        core.nexus.receiveNxmUrl(url);
    } catch (error) {
        log.warn('nxm link was not accepted', error);
    }
}

// ─────────────────────────────── shell ───────────────────────────────

/**
 * App shell: main window, tray, deep links, auto-update, Discord presence, OS integration.
 * Called once after every service exists and IPC is attached.
 */
export function startShell(core: Core, options: ShellOptions): void {
    const rt = getRuntime(core);
    const { log, tray, updater, presence } = rt;
    const store = getSettingsStore();
    const initial = core.settings.get();

    const openWindow = (first: boolean): BrowserWindow => {
        const window = createMainWindow({ core, options, store, tray, initial: first });
        window.on('closed', () => {
            if (mainWindow === window) mainWindow = null;
            tray.destroy();
            if (process.platform !== 'darwin') app.quit();
        });
        mainWindow = window;
        return window;
    };
    const showWindow = (): void => {
        const window = getMainWindow() ?? openWindow(false);
        tray.restore(window);
    };

    applyNxmProtocol(initial.integrations.nxmLinks, log);
    applyLaunchAtLogin(initial.startup.launchAtLogin, log);
    openWindow(true);

    // a link that launched the app
    forwardNxm(core, findNxmArg(process.argv), log);

    app.on('second-instance', (_event, argv) => {
        showWindow();
        forwardNxm(core, findNxmArg(argv), log);
    });
    app.on('open-url', (event, url) => {
        event.preventDefault();
        forwardNxm(core, findNxmArg([url]), log);
        if (app.isReady()) showWindow();
    });
    app.on('activate', () => {
        if (!getMainWindow()) openWindow(false);
    });
    app.on('window-all-closed', () => {
        if (process.platform !== 'darwin') app.quit();
    });
    app.on('before-quit', () => {
        tray.destroy();
        presence.dispose();
        updater.stop();
    });
    app.on('will-quit', () => {
        store?.flush();
    });

    core.settings.onChange((next: Settings, previous: Settings) => {
        if (next.integrations.nxmLinks !== previous.integrations.nxmLinks) applyNxmProtocol(next.integrations.nxmLinks, log);
        if (next.startup.launchAtLogin !== previous.startup.launchAtLogin) applyLaunchAtLogin(next.startup.launchAtLogin, log);
        if (!next.startup.minimizeToTray && previous.startup.minimizeToTray && tray.active) showWindow();
        if (next.updates.auto !== previous.updates.auto) updater.setAuto(next.updates.auto);
        if (next.integrations.discordRpc !== previous.integrations.discordRpc) presence.setEnabled(next.integrations.discordRpc);
        if (next.activeGameId !== previous.activeGameId) void presence.refresh();
        if (next.devtools !== previous.devtools) {
            const window = getMainWindow();
            if (window && next.devtools) openDevtools(window);
            else if (window) window.webContents.closeDevTools();
        }
    });

    updater.setAuto(initial.updates.auto);
    presence.setEnabled(initial.integrations.discordRpc);
}

/** Handlers: app.*, jobs.*, updater.* */
export function registerShellHandlers(ipc: IpcRouter, core: Core): void {
    const rt = getRuntime(core);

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
        return { maximized: !window.isDestroyed() && window.isMaximized() };
    });
    ipc.handle('app.openExternal', ({ url }) => openExternalSafe(url));
    ipc.handle('app.reveal', async ({ target }) => {
        const plan = await planReveal(target, {
            logFile: core.paths.logFile,
            cacheDir: () => core.settings.get().cacheDir,
            gameConfigsDir: core.paths.gameConfigsDir,
            resolveGame: (gameId) => core.games.resolve(gameId),
        });
        if (plan.mode === 'file') {
            shell.showItemInFolder(plan.path);
            return;
        }
        const error = await shell.openPath(plan.path);
        if (error) throw new AppError('IO', `Could not open the folder: ${error}`);
    });
    ipc.handle('app.toggleDevtools', (_args, ctx) => {
        const window = ctx.window ?? getMainWindow();
        if (!window) return;
        if (window.webContents.isDevToolsOpened()) window.webContents.closeDevTools();
        else openDevtools(window);
    });
    ipc.handle('app.userCount', () => rt.userCount());

    ipc.handle('jobs.list', () => core.jobs.list());
    ipc.handle('jobs.cancel', ({ jobId }) => core.jobs.cancel(jobId));
    ipc.handle('jobs.dismiss', ({ jobId }) => core.jobs.dismiss(jobId));

    ipc.handle('updater.state', () => rt.updater.getState());
    ipc.handle('updater.check', () => rt.updater.check());
    ipc.handle('updater.install', () => rt.updater.install());
}

