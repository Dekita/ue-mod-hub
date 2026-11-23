import type { Core, NexusService } from '../core';
import type { IpcRouter } from '../ipc';
import { notImplemented } from '../base/stub';

export function createNexusService(_core: Core): NexusService {
    return notImplemented('nexus');
}

/** Handlers: nexus.* and nxm.* */
export function registerNexusHandlers(_ipc: IpcRouter, _core: Core): void {}
