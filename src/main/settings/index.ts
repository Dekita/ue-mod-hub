/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/settings/index.ts
* 
* Exposes the settings store and secrets cipher for the app shell, backed by Electron safeStorage.
* 
*/
import { BrowserWindow, dialog, safeStorage } from 'electron';
import type { OpenDialogOptions } from 'electron';
import type { AppStateService, Core, SecretsService, SettingsService } from '../core';
import type { IpcRouter } from '../ipc';
import { importLegacySecrets } from './legacy-secrets';
import { readLegacyStore } from './legacy-store';
import type { SecretCipher } from './secrets';
import { SecretsStore } from './secrets';
import { SettingsStore } from './store';

export type { WindowState } from './schema';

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

/** `appState` is the same store's main-only side (install id, window bounds, flush), for the app shell. */
export function createSettings(core: Pick<Core, 'logger' | 'paths' | 'events'>): { settings: SettingsService; secrets: SecretsService; appState: AppStateService } {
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

    importLegacySecrets({ settings, secrets, userData, log });

    return { settings, secrets, appState: settings };
}

/** Handlers: settings.* */
export function registerSettingsHandlers(ipc: IpcRouter, core: Pick<Core, 'settings'>): void {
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
