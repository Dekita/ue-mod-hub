/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/shell/updater-adapter.ts
* 
* Wraps electron-updater behind the UpdaterAdapter interface, loaded only in packaged builds.
* 
* electron-updater behind the `UpdaterAdapter` interface. Loaded only in packaged builds.
* 
*/
import type { Logger } from '../core';
import type { UpdaterAdapter, UpdaterEvent } from './updater';

export async function createElectronUpdaterAdapter(logger: Logger): Promise<UpdaterAdapter> {
    // electron-updater is CommonJS: depending on how the bundle loads it, the exports sit on the
    // namespace or on its `default`.
    const loaded = await import('electron-updater');
    const autoUpdater = loaded.autoUpdater ?? (loaded as unknown as { default?: typeof loaded }).default?.autoUpdater;
    if (!autoUpdater) throw new Error('electron-updater did not load');
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.logger = {
        info: (message?: unknown) => logger.debug(String(message)),
        warn: (message?: unknown) => logger.warn(String(message)),
        error: (message?: unknown) => logger.error(String(message)),
    };

    const listeners = new Set<(event: UpdaterEvent) => void>();
    const send = (event: UpdaterEvent): void => {
        for (const listener of listeners) listener(event);
    };
    const version = (info: unknown): string | null => {
        const v = info && typeof info === 'object' ? (info as { version?: unknown }).version : undefined;
        return typeof v === 'string' ? v : null;
    };

    autoUpdater.on('checking-for-update', () => send({ type: 'checking' }));
    autoUpdater.on('update-available', (info) => send({ type: 'available', version: version(info) }));
    autoUpdater.on('update-not-available', () => send({ type: 'notAvailable' }));
    autoUpdater.on('download-progress', (progress) => send({ type: 'progress', percent: progress.percent }));
    autoUpdater.on('update-downloaded', (info) => send({ type: 'downloaded', version: version(info) }));
    autoUpdater.on('error', (error) => send({ type: 'error', message: error instanceof Error ? error.message : String(error) }));

    return {
        onEvent(listener) {
            listeners.add(listener);
        },
        async check() {
            await autoUpdater.checkForUpdates();
        },
        // Starts the installer before the app's own quit events run: the caller must have dealt with
        // running jobs and unsaved state already (UpdaterController.install does).
        // electron-updater reports an installer it could not start (no downloaded file, a start that
        // threw) only as an `error` event sent during the call, and then does not quit: that becomes
        // a throw here, so the caller knows the app keeps running.
        quitAndInstall() {
            const failures: Error[] = [];
            const onError = (error: unknown): void => void failures.push(error instanceof Error ? error : new Error(String(error)));
            autoUpdater.on('error', onError);
            try {
                autoUpdater.quitAndInstall(true, true);
            } finally {
                autoUpdater.off('error', onError);
            }
            if (failures[0]) throw failures[0];
        },
    };
}
