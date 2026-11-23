import type { Core, SecretsService, SettingsService } from '../core';
import type { IpcRouter } from '../ipc';
import { notImplemented } from '../base/stub';

export function createSettings(_core: Core): { settings: SettingsService; secrets: SecretsService } {
    return { settings: notImplemented('settings'), secrets: notImplemented('secrets') };
}

/** Handlers: settings.* */
export function registerSettingsHandlers(_ipc: IpcRouter, _core: Core): void {}
