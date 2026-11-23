/** electron-updater behind the `UpdaterAdapter` interface. Loaded only in packaged builds. */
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
        quitAndInstall() {
            autoUpdater.quitAndInstall(true, true);
        },
    };
}
