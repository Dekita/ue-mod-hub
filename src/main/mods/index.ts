import type { Core, ModsService } from '../core';
import type { IpcRouter } from '../ipc';
import { notImplemented } from '../base/stub';

export function createModsService(_core: Core): ModsService {
    return notImplemented('mods');
}

/** Handlers: mods.* */
export function registerModsHandlers(_ipc: IpcRouter, _core: Core): void {}
