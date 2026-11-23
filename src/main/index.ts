import { BrowserWindow, app, ipcMain } from 'electron';
import { join } from 'node:path';
import type { Core } from './core';
import { createEventBus } from './base/events';
import { createJobsService } from './base/jobs';
import { createLogger } from './base/logger';
import { configureUserData, resolveAppPaths } from './base/paths';
import { hardenSession, isTrustedSender, lockDownWebContents, registerAppProtocol, registerAppScheme } from './base/security';
import { IpcRouter } from './ipc';
import { createArchiveService } from './archive';
import { createGamesService, gamesManagerOf, registerGamesHandlers, serveGameArt } from './games';
import { registerLogsHandlers } from './logs';
import { createModloaderService, registerModloaderHandlers } from './modloader';
import { createModsService, registerModsHandlers } from './mods';
import { createDownloadService } from './net';
import { createNexusService, registerNexusHandlers } from './nexus';
import { createServersService, registerServersHandlers } from './servers';
import { createSettings, registerSettingsHandlers } from './settings';
import { registerShellHandlers, startShell } from './shell';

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
    void app.whenReady().then(() => {
        const paths = resolveAppPaths(app);
        const logger = createLogger(paths.logFile, { echo: !app.isPackaged });
        process.on('uncaughtException', (error) => logger.error('uncaught exception', error));
        process.on('unhandledRejection', (reason) => logger.error('unhandled rejection', reason));
        logger.info(`${app.getName()} ${app.getVersion()} starting`, { userData: paths.userData, packaged: app.isPackaged });

        const events = createEventBus();
        const core = { paths, logger, events } as Core;
        core.jobs = createJobsService({ events, logger });
        const { settings, secrets } = createSettings(core);
        core.settings = settings;
        core.secrets = secrets;
        core.downloads = createDownloadService(core);
        core.archives = createArchiveService(core);
        core.games = createGamesService(core);
        core.modloader = createModloaderService(core);
        core.nexus = createNexusService(core);
        core.mods = createModsService(core);
        core.servers = createServersService(core);

        hardenSession(devServerUrl);
        lockDownWebContents(app, devServerUrl, logger.child('security'));
        registerAppProtocol({
            rendererDir: devServerUrl ? null : join(__dirname, '../renderer'),
            gameArt: (request) => serveGameArt(request, (key, name) => gamesManagerOf(core).artFile(key, name)),
        });

        const ipc = new IpcRouter(
            logger.child('ipc'),
            (event) => isTrustedSender(event, devServerUrl),
            (sender) => BrowserWindow.fromWebContents(sender),
        );
        registerShellHandlers(ipc, core);
        registerSettingsHandlers(ipc, core);
        registerGamesHandlers(ipc, core);
        registerModloaderHandlers(ipc, core);
        registerLogsHandlers(ipc, core);
        registerNexusHandlers(ipc, core);
        registerModsHandlers(ipc, core);
        registerServersHandlers(ipc, core);
        ipc.attach(ipcMain);
        const missing = ipc.missing();
        if (missing.length > 0) logger.warn(`commands without a handler: ${missing.join(', ')}`);

        app.off('open-url', bufferEarlyUrl);
        startShell(core, { devServerUrl, preloadPath: join(__dirname, '../preload/index.js') });
        for (const url of earlyUrls) core.nexus.receiveNxmUrl(url);
    });
}
