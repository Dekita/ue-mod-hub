/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/index.ts
* 
* Electron main entry that sets up the app scheme, user data, services and windows.
* 
*/
import { BrowserWindow, app, dialog, ipcMain } from 'electron';
import { join } from 'node:path';
import type { AppStateService, Logger } from './core';
import { createContainer } from './base/container';
import { KeyedMutex } from './base/mutex';
import { createEventBus } from './base/events';
import { createJobsService } from './base/jobs';
import { createLogger } from './base/logger';
import { configureUserData, resolveAppPaths, wipeTempDir } from './base/paths';
import { runStartup } from './base/startup';
import { hardenSession, isTrustedSender, lockDownWebContents, registerAppProtocol, registerAppScheme } from './base/security';
import { IpcRouter } from './ipc';
import { createArchiveService } from './archive';
import { createGamesService, registerGamesHandlers, serveGameArt } from './games';
import { registerLogsHandlers } from './logs';
import { createModloaderService, registerModloaderHandlers } from './modloader';
import { createModsService, registerModsHandlers } from './mods';
import { createDownloadService } from './net';
import { createNexusService, registerNexusHandlers } from './nexus';
import { createSettings, registerSettingsHandlers } from './settings';
import { createShell, registerShellHandlers, startShell } from './shell';

const devServerUrl = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL'];

registerAppScheme();
configureUserData(app);

// macOS delivers a link that launched the app through `open-url` before `ready`; keep it for the shell.
const earlyUrls: string[] = [];
const bufferEarlyUrl = (event: Electron.Event, url: string): void => {
    event.preventDefault();
    earlyUrls.push(url);
};
app.on('open-url', bufferEarlyUrl);

// Packaged builds are single-instance; a second launch hands its argv (deep links) to the first.
const hasLock = !app.isPackaged || app.requestSingleInstanceLock();

if (!hasLock) {
    app.quit();
} else {
    // Set as start-up gets that far, for the failure path below.
    let startupLog: Logger | null = null;
    let startupLogFile: string | null = null;

    const start = (): void => {
        const paths = resolveAppPaths(app);
        const logger = createLogger(paths.logFile, { echo: !app.isPackaged, debug: !app.isPackaged });
        startupLog = logger;
        startupLogFile = paths.logFile;
        // Set once the settings are loaded, for the crash handler below.
        let appState: AppStateService | null = null;
        // Set once the jobs service exists, for the crash handler below.
        let abortJobs: (() => void) | null = null;
        // State after an uncaught exception is unknown: record it, save what can be saved, tell the
        // running jobs to stop (the abort is sent before this returns; they get no time to put files
        // back, their journals do that on the next start) and stop.
        process.on('uncaughtException', (error) => {
            logger.error('uncaught exception; exiting', error);
            try {
                appState?.flush();
            } catch {
                // exiting anyway
            }
            try {
                abortJobs?.();
            } catch {
                // exiting anyway
            }
            app.exit(1);
        });
        process.on('unhandledRejection', (reason) => logger.error('unhandled rejection', reason));
        logger.info(`${app.getName()} ${app.getVersion()} starting`, { userData: paths.userData, packaged: app.isPackaged });
        void wipeTempDir(paths.tempDir).then((failed) => {
            if (failed.length > 0) logger.warn(`could not clear ${failed.length} leftover item(s) in ${paths.tempDir}`);
        });

        const events = createEventBus();
        const gameLocks = new KeyedMutex();
        const { core, provide, assertComplete } = createContainer({ paths, logger, events, gameLocks });
        const jobs = createJobsService({ events, logger });
        provide('jobs', jobs);
        abortJobs = () => void jobs.shutdown(0).catch(() => undefined);
        const created = createSettings(core);
        appState = created.appState;
        provide('settings', created.settings);
        provide('secrets', created.secrets);
        provide('downloads', createDownloadService(core));
        provide('archives', createArchiveService(core));
        // Each service is created with the whole container (the others are read lazily, see
        // base/container.ts) but declares the slice it uses. `core.<service>` is the small interface
        // the other services see; the full one goes to that service's own handlers below.
        const games = createGamesService(core);
        provide('games', games);
        const modloader = createModloaderService(core);
        provide('modloader', modloader);
        const nexus = createNexusService(core);
        provide('nexus', nexus);
        const mods = createModsService(core);
        provide('mods', mods);
        assertComplete();

        hardenSession(devServerUrl);
        lockDownWebContents(app, devServerUrl, logger.child('security'));
        registerAppProtocol({
            rendererDir: devServerUrl ? null : join(__dirname, '../renderer'),
            gameArt: (request) => serveGameArt(request, (key, name) => games.artFile(key, name)),
        });

        const ipc = new IpcRouter(
            logger.child('ipc'),
            (event) => isTrustedSender(event, devServerUrl),
            (sender) => BrowserWindow.fromWebContents(sender),
        );
        const shell = createShell(core, created.appState, { jobs, gameLocks });
        registerShellHandlers(ipc, shell);
        registerSettingsHandlers(ipc, core);
        registerGamesHandlers(ipc, games);
        registerModloaderHandlers(ipc, modloader);
        registerLogsHandlers(ipc, core);
        registerNexusHandlers(ipc, nexus, core);
        registerModsHandlers(ipc, mods);
        ipc.attach(ipcMain);
        const missing = ipc.missing();
        if (missing.length > 0) logger.warn(`commands without a handler: ${missing.join(', ')}`);

        app.off('open-url', bufferEarlyUrl);
        startShell(shell, { devServerUrl, preloadPath: join(__dirname, '../preload/index.js') });
        for (const url of earlyUrls) core.nexus.receiveNxmUrl(url);
    };

    // A start-up that throws must not leave a windowless process holding the single-instance lock:
    // say what happened and exit (which releases the lock).
    void app.whenReady().then(() =>
        runStartup(start, () => ({
            log: (error) => startupLog?.error('start-up failed; exiting', error),
            showError: (title, message) => dialog.showErrorBox(title, message),
            exit: (code) => app.exit(code),
            appName: app.getName(),
            logFile: startupLogFile,
        })),
    );
}
