import type { App } from 'electron';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { AppPaths } from '../core';

/** Dev builds use a separate "(dev)" profile so they never touch a real install's data. */
export function configureUserData(app: App): void {
    if (!app.isPackaged) app.setPath('userData', `${app.getPath('userData')} (dev)`);
}

export function resolveAppPaths(app: App): AppPaths {
    const userData = app.getPath('userData');
    const paths: AppPaths = {
        userData,
        logFile: join(userData, 'app.log'),
        stateDir: join(userData, 'state'),
        tempDir: join(userData, 'temp'),
        resourcesDir: app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources'),
        gameConfigsDir: join(userData, 'games'),
        defaultCacheDir: join(app.getPath('documents'), 'ModHubCache'),
    };
    mkdirSync(paths.stateDir, { recursive: true });
    mkdirSync(paths.tempDir, { recursive: true });
    mkdirSync(paths.gameConfigsDir, { recursive: true });
    return paths;
}
