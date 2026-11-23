import { BrowserWindow, dialog, safeStorage } from 'electron';
import type { OpenDialogOptions } from 'electron';
import type { Core, SecretsService, SettingsService } from '../core';
import type { IpcRouter } from '../ipc';
import { readLegacyStore } from '../base/legacy-store';
import { migrateLegacySecrets } from './migrate';
import type { SecretCipher } from './secrets';
import { SecretsStore } from './secrets';
import { SettingsStore } from './store';

export type { WindowState } from './schema';
export type { SettingsStore } from './store';

let store: SettingsStore | null = null;

/** The concrete store, for the app shell (install uuid, window bounds, flush). Null before createSettings. */
export function getSettingsStore(): SettingsStore | null {
    return store;
}

/** safeStorage-backed cipher. Linux "basic_text" (hard-coded key) is treated as no encryption. */
export const safeStorageCipher: SecretCipher = {
    isAvailable() {
        if (!safeStorage.isEncryptionAvailable()) return false;
        if (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text') return false;
        return true;
    },
    encrypt(plain) {
        return safeStorage.encryptString(plain);
    },
    decrypt(cipher) {
        return safeStorage.decryptString(Buffer.from(cipher));
    },
};

export function createSettings(core: Core): { settings: SettingsService; secrets: SecretsService } {
    const log = core.logger.child('settings');
    const userData = core.paths.userData;
    const settings = new SettingsStore({
        stateDir: core.paths.stateDir,
        defaultCacheDir: core.paths.defaultCacheDir,
        logger: log,
        readLegacy: () => readLegacyStore(userData, '[dek.ue.appdata]'),
        emit: (value) => core.events.emit('settings.changed', value),
    });
    const secrets = new SecretsStore(core.paths.stateDir, safeStorageCipher, log.child('secrets'));

    if (!settings.legacySecretsMigrated) {
        try {
            const legacy = migrateLegacySecrets(
                readLegacyStore(userData, '[dek.ue.appdata]'),
                readLegacyStore(userData, '[dek.ue.server.pass]'),
            );
            if (secrets.importLegacy(legacy)) settings.markLegacySecretsMigrated();
            else log.warn('legacy secrets imported for this session only (secure storage unavailable); will retry next launch');
        } catch (error) {
            log.warn('could not import legacy secrets', error);
        }
    }

    store = settings;
    return { settings, secrets };
}

/** Handlers: settings.* */
export function registerSettingsHandlers(ipc: IpcRouter, core: Core): void {
    ipc.handle('settings.get', () => core.settings.get());
    ipc.handle('settings.update', ({ patch }) => core.settings.update(patch));
    ipc.handle('settings.pickCacheDir', async (_args, ctx) => {
        const options: OpenDialogOptions = {
            title: 'Choose the mod archive cache folder',
            defaultPath: core.settings.get().cacheDir,
            properties: ['openDirectory', 'createDirectory', 'promptToCreate'],
        };
        const parent = ctx.window ?? BrowserWindow.getFocusedWindow();
        const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
        const picked = result.filePaths[0];
        if (result.canceled || !picked) return null;
        return core.settings.setCacheDir(picked);
    });
}
