/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/base/paths.ts
* 
* Resolves the app's data folder paths and gives dev builds a separate profile.
* 
*/
import type { App } from 'electron';
import { mkdirSync, readdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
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

/**
 * Removes what an earlier run left in the scratch folder (staged extractions of a run that crashed
 * or was closed mid-job). The entries are listed synchronously, before any job of this run can
 * create its own, and removed in the background. Resolves with the names that could not be removed.
 */
export function wipeTempDir(tempDir: string): Promise<string[]> {
    let names: string[];
    try {
        names = readdirSync(tempDir);
    } catch {
        return Promise.resolve([]);
    }
    return Promise.all(
        names.map((name) =>
            rm(join(tempDir, name), { recursive: true, force: true, maxRetries: 2 }).then(
                () => null,
                () => name,
            ),
        ),
    ).then((failed) => failed.filter((name): name is string => name !== null));
}
