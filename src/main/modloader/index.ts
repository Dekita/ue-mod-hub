import type { Core, ModloaderService } from '../core';
import type { IpcRouter } from '../ipc';
import { notImplemented } from '../base/stub';

export function createModloaderService(_core: Core): ModloaderService {
    return notImplemented('modloader');
}

/** Handlers: modloader.* */
export function registerModloaderHandlers(_ipc: IpcRouter, _core: Core): void {}
