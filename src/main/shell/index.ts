/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/shell/index.ts
* 
* Starts the app shell and registers the IPC handlers for window, tray, updater and related services.
* 
*/
import { app, dialog, net, session, shell } from 'electron';
import type { BrowserWindow } from 'electron';
import { AppError } from '@shared/errors';
import type { Settings } from '@shared/types';
import type { AppStateService, Core, GameLockWatch, Logger } from '../core';
import type { JobsHost } from '../base/jobs';
import type { IpcRouter } from '../ipc';
import { openExternalSafe } from '../base/security';
import { UPDATER_PARTITION, proxyConfig, proxyGate, watchProxy } from '../settings/proxy';
import type { ProxyConfig } from '../settings/proxy';
import { findNxmArg } from './deeplinks';
import { setLinuxLaunchAtLogin, setLinuxNxmHandler } from './linux-desktop';
import type { LinuxDesktopEnv } from './linux-desktop';
import { DiscordPresence } from './discord';
import type { PresenceGame } from './discord';
import { connectDiscord } from './discord-client';
import { createQuitGuard, quitMessage } from './quit';
import type { QuitGuard } from './quit';
import { planReveal } from './reveal';
import { TrayController, loadAppIcon } from './tray';
import { UpdaterController } from './updater';
import { createElectronUpdaterAdapter } from './updater-adapter';
import { createUserCounter } from './user-count';
import { createMainWindow, openDevtools } from './window';
import type { ShellOptions } from './window';

export type { ShellOptions } from './window';

/** What the app shell reads from the services. */
export type ShellCore = Pick<Core, 'events' | 'games' | 'jobs' | 'logger' | 'nexus' | 'paths' | 'settings'>;

/**
 * One app shell: what its IPC handlers need before the window exists, and the window once there
 * is one. Created once (createShell), then handed to registerShellHandlers and startShell.
 */
export interface Shell {
    core: ShellCore;
    appState: AppStateService;
    log: Logger;
    updater: UpdaterController;
    quitGuard: QuitGuard;
    userCount: () => Promise<number | null>;
    tray: TrayController;
    presence: DiscordPresence;
    window: BrowserWindow | null;
}

function getMainWindow(shell: Shell): BrowserWindow | null {
    return shell.window && !shell.window.isDestroyed() ? shell.window : null;
}

/** What the quit check needs beyond the services: who created them holds it (see main/index.ts). */
export interface ShellHost {
    jobs: JobsHost;
    gameLocks: GameLockWatch;
}

export function createShell(core: ShellCore, appState: AppStateService, host: ShellHost): Shell {
    const log = core.logger.child('shell');
    const updaterLog = core.logger.child('updater');
    const tray = new TrayController(() => loadAppIcon(core.paths.resourcesDir), app.getName(), () => app.quit());
    // Everything that ends the app asks here first: closing the window, quitting, installing an update.
    const quitGuard = createQuitGuard({
        jobs: host.jobs,
        locks: host.gameLocks,
        logger: log,
        quit: () => app.quit(),
        save: () => appState.flush(),
        confirm: async (running) => {
            const options: Electron.MessageBoxOptions = {
                type: 'warning',
                title: app.getName(),
                ...quitMessage(running),
                buttons: ['Keep running', 'Cancel and quit'],
                defaultId: 0,
                cancelId: 0,
                noLink: true,
            };
            const window = getMainWindow(appShell);
            // A minimized window counts as visible, and a question that belongs to it would stay down there with it.
            if (window && (!window.isVisible() || window.isMinimized())) tray.restore(window);
            const { response } = window ? await dialog.showMessageBox(window, options) : await dialog.showMessageBox(options);
            return response === 1 ? 'quit' : 'wait';
        },
    });
    const appShell: Shell = {
        core,
        appState,
        log,
        updater: new UpdaterController({
            currentVersion: app.getVersion(),
            enabled: app.isPackaged,
            // Update checks and downloads wait for the proxy like every other request.
            createAdapter: async () => {
                const adapter = await createElectronUpdaterAdapter(updaterLog);
                const check = (): Promise<void> => proxyGate.ready().then(() => adapter.check());
                return { ...adapter, check };
            },
            emit: (state) => core.events.emit('updater.changed', state),
            beforeInstall: () => quitGuard.settle(),
            installFailed: () => quitGuard.release(),
            logger: updaterLog,
        }),
        quitGuard,
        userCount: createUserCounter({
            fetch: (url, init) => proxyGate.ready().then(() => net.fetch(url, init)),
            uuid: () => appState.uuid,
            version: app.getVersion(),
        }),
        tray,
        presence: new DiscordPresence({
            connect: connectDiscord,
            resolveGame: () => presenceGame(core),
            logger: core.logger.child('discord'),
        }),
        window: null,
    };
    return appShell;
}

async function presenceGame(core: Pick<Core, 'games' | 'settings'>): Promise<PresenceGame | null> {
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
        const managed = (await core.games.summaries()).find((game) => game.id === gameId);
        if (managed) return { name: managed.name, nexusSlug: managed.nexusSlug, appNexusModId: managed.appNexusModId };
    } catch {
        // ignore
    }
    return null;
}

// ─────────────────────────── OS integration ───────────────────────────

/** Where the Linux .desktop files point: the AppImage file, not its mount folder (which changes every start). */
function linuxDesktopEnv(): LinuxDesktopEnv {
    return { home: app.getPath('home'), executable: process.env['APPIMAGE'] || process.execPath, dataHome: process.env['XDG_DATA_HOME'], configHome: process.env['XDG_CONFIG_HOME'] };
}

function applyNxmProtocol(enabled: boolean, log: Logger): void {
    if (!app.isPackaged) return;
    if (process.platform === 'linux') {
        setLinuxNxmHandler(enabled, linuxDesktopEnv()).then(
            () => log.info(enabled ? 'registered the nxm:// handler (xdg-mime)' : 'removed the nxm:// handler'),
            (error: unknown) => log.warn('could not register as the nxm:// handler (is xdg-utils installed?)', error),
        );
        return;
    }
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

/** The sessions requests are made in: the default one, and electron-updater's own in packaged builds (only they check for updates). */
function proxySessions(): Electron.Session[] {
    const sessions = [session.defaultSession];
    // Opened the way electron-updater opens it.
    if (app.isPackaged) sessions.push(session.fromPartition(UPDATER_PARTITION, { cache: false }));
    return sessions;
}

const isLocalUrl = (url: string): boolean => {
    try {
        return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);
    } catch {
        return false;
    }
};

/**
 * Refuses (or lets through again) every web request of the sessions. On while a custom proxy could
 * not be applied: the main process already holds its own requests back (see ProxyGate), this also
 * stops what the window loads by itself (pictures). The dev server on this machine is let through.
 */
function blockWebRequests(blocked: boolean): void {
    for (const target of proxySessions()) {
        if (blocked) target.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (details, callback) => callback({ cancel: !isLocalUrl(details.url) }));
        else target.webRequest.onBeforeRequest(null);
    }
}

/** Counts the proxy settings handed to applyProxy, so only the latest one lifts the request block. */
let proxyTurn = 0;

/**
 * Points the app's sessions at the chosen proxy: the default one (Nexus requests, downloads,
 * pictures) and electron-updater's own (update checks and downloads; it does not use the default
 * session). A custom address that does not parse falls back to the system's settings.
 * Resolves once the proxy is in place; until then, and when a custom proxy could not be applied,
 * requests are held back (see ProxyGate) rather than sent around it.
 */
async function applyProxy(network: Settings['network'], log: Logger): Promise<void> {
    const turn = ++proxyTurn;
    // A custom proxy is not in place until `setProxy` is back, however long that takes: until then
    // nothing the window loads by itself (pictures) may go out the old way. Lifted below once applied.
    if (proxyConfig(network).mode === 'fixed_servers') {
        try {
            blockWebRequests(true);
        } catch (error) {
            log.warn('could not hold the requests back while the proxy is set up', error);
        }
    }
    await proxyGate.set(
        network,
        async (config: ProxyConfig) => {
            const sessions = proxySessions();
            await Promise.all(sessions.map((target) => target.setProxy(config)));
            for (const target of sessions) void target.closeAllConnections().catch(() => undefined);
            log.info(`proxy: ${config.mode === 'fixed_servers' ? `${config.proxyRules.split('://')[0] ?? ''} proxy` : config.mode}`);
        },
        log,
    );
    // Settings are applied in order: with a later one still on its way, that one decides.
    if (turn !== proxyTurn) return;
    try {
        blockWebRequests(proxyGate.blocked);
    } catch (error) {
        log.warn('could not change the request block', error);
    }
    if (proxyGate.blocked) log.error('the custom proxy could not be applied: requests are refused until the network setting is changed');
}

function applyLaunchAtLogin(enabled: boolean, log: Logger): void {
    if (!app.isPackaged) return;
    if (process.platform === 'linux') {
        setLinuxLaunchAtLogin(enabled, linuxDesktopEnv()).catch((error: unknown) => log.warn('could not change the launch-at-login setting', error));
        return;
    }
    try {
        if (app.getLoginItemSettings().openAtLogin !== enabled) app.setLoginItemSettings({ openAtLogin: enabled });
    } catch (error) {
        log.warn('could not change the launch-at-login setting', error);
    }
}

function forwardNxm(core: Pick<Core, 'nexus'>, url: string | null, log: Logger): void {
    if (!url) return;
    log.info('received nxm link');
    try {
        core.nexus.receiveNxmUrl(url);
    } catch (error) {
        log.warn('nxm link was not accepted', error);
    }
}

// ─────────────────────────────── shell ───────────────────────────────

/** How long the first window waits for the proxy setting to be applied. */
const PROXY_WAIT_MS = 5_000;

/**
 * App shell: main window, tray, deep links, auto-update, Discord presence, OS integration.
 * Called once after every service exists and IPC is attached.
 */
export function startShell(appShell: Shell, options: ShellOptions): void {
    const { core, log, tray, updater, presence, quitGuard, appState: store } = appShell;
    const initial = core.settings.get();

    const openWindow = (first: boolean): BrowserWindow => {
        const window = createMainWindow({ core, options, store, tray, initial: first });
        // Closing the window quits the app (except on macOS): not while jobs run, unless the user says so.
        window.on('close', (event) => {
            if (process.platform !== 'darwin' && !quitGuard.request()) event.preventDefault();
        });
        // Windows shutting down, restarting or logging off: no quit events follow (`before-quit` and
        // `will-quit` are not sent), and the process is ended shortly after. Windows first asks
        // (another program may still call the shutdown off, so only save), then tells: abort the
        // jobs and save right there.
        window.on('query-session-end', () => {
            try {
                store.flush();
            } catch (error) {
                log.error('could not save the state before the session ends', error);
            }
        });
        window.on('session-end', () => {
            log.info('the system session is ending');
            quitGuard.endSession();
        });
        window.on('closed', () => {
            if (appShell.window === window) appShell.window = null;
            tray.destroy();
            if (process.platform !== 'darwin') app.quit();
        });
        appShell.window = window;
        return window;
    };
    const showWindow = (): void => {
        const window = getMainWindow(appShell) ?? openWindow(false);
        tray.restore(window);
    };

    applyNxmProtocol(initial.integrations.nxmLinks, log);
    applyLaunchAtLogin(initial.startup.launchAtLogin, log);
    // The window loads pictures by itself, so it opens once the proxy is in place. Applying it takes
    // a moment; should it never come back, the window opens anyway (the main process still holds its
    // own requests back until it does, and with a custom proxy the window's are refused, see applyProxy).
    let opened = false;
    const openFirst = (): void => {
        if (opened) return;
        opened = true;
        clearTimeout(proxyWait);
        if (!getMainWindow(appShell)) openWindow(true);
    };
    const proxyWait = setTimeout(() => {
        log.warn('the proxy setting is taking long to apply; opening the window');
        openFirst();
    }, PROXY_WAIT_MS);
    void applyProxy(initial.network, log).then(openFirst);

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
        if (!getMainWindow(appShell)) openWindow(false);
    });
    app.on('window-all-closed', () => {
        if (process.platform !== 'darwin') app.quit();
    });
    app.on('before-quit', (event) => {
        if (!quitGuard.request()) event.preventDefault();
    });
    // Only here is the quit certain: after `before-quit` a window can still refuse to close, and the
    // app then goes on running, with its tray icon, presence and update checks.
    app.on('will-quit', () => {
        store.flush();
        tray.destroy();
        presence.dispose();
        updater.stop();
    });

    watchProxy(core.settings, (network) => void applyProxy(network, log));
    core.settings.onChange((next: Settings, previous: Settings) => {
        if (next.integrations.nxmLinks !== previous.integrations.nxmLinks) applyNxmProtocol(next.integrations.nxmLinks, log);
        if (next.startup.launchAtLogin !== previous.startup.launchAtLogin) applyLaunchAtLogin(next.startup.launchAtLogin, log);
        if (!next.startup.minimizeToTray && previous.startup.minimizeToTray && tray.active) showWindow();
        if (next.updates.auto !== previous.updates.auto) updater.setAuto(next.updates.auto);
        if (next.integrations.discordRpc !== previous.integrations.discordRpc) presence.setEnabled(next.integrations.discordRpc);
        if (next.activeGameId !== previous.activeGameId) void presence.refresh();
        if (next.devtools !== previous.devtools) {
            const window = getMainWindow(appShell);
            if (window && next.devtools) openDevtools(window);
            else if (window) window.webContents.closeDevTools();
        }
    });

    updater.setAuto(initial.updates.auto);
    presence.setEnabled(initial.integrations.discordRpc);
}

/** Handlers: app.*, jobs.*, updater.* */
export function registerShellHandlers(ipc: IpcRouter, appShell: Shell): void {
    const { core } = appShell;
    const rt = appShell;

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
        const window = ctx.window ?? getMainWindow(appShell);
        if (!window) return;
        if (window.webContents.isDevToolsOpened()) window.webContents.closeDevTools();
        else openDevtools(window);
    });
    // Opted out: no request at all (the counter just doesn't show).
    ipc.handle('app.userCount', () => (core.settings.get().integrations.userCount ? rt.userCount() : null));

    ipc.handle('jobs.list', () => core.jobs.list());
    ipc.handle('jobs.cancel', ({ jobId }) => core.jobs.cancel(jobId));
    ipc.handle('jobs.answer', ({ jobId, questionId, choice }) => core.jobs.answer(jobId, questionId, choice));
    ipc.handle('jobs.dismiss', ({ jobId }) => core.jobs.dismiss(jobId));

    ipc.handle('updater.state', () => rt.updater.getState());
    ipc.handle('updater.check', () => rt.updater.check());
    ipc.handle('updater.install', () => rt.updater.install());
}

