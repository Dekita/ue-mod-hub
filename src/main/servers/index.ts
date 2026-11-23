import type { Core, ServersService } from '../core';
import type { IpcRouter } from '../ipc';
import { notImplemented } from '../base/stub';

export function createServersService(_core: Core): ServersService {
    return notImplemented('servers');
}

/** Handlers: servers.* */
export function registerServersHandlers(_ipc: IpcRouter, _core: Core): void {}
