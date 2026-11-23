import { AppError } from '@shared/errors';
import type { Core } from '../core';
import type { IpcRouter } from '../ipc';
import type { ServersServiceImpl } from './service';

const impls = new WeakMap<Core, ServersServiceImpl>();

/** Lets the handlers reach the commands that are not part of the shared ServersService interface. */
export function attachServersImpl(core: Core, impl: ServersServiceImpl): void {
    impls.set(core, impl);
}

function implFor(core: Core): ServersServiceImpl {
    const impl = impls.get(core);
    if (!impl) throw new AppError('INTERNAL', 'Servers service not initialised');
    return impl;
}

/** Handlers: servers.* */
export function registerServersHandlers(ipc: IpcRouter, core: Core): void {
    ipc.handle('servers.list', ({ gameId, refresh }) => implFor(core).list(gameId, refresh));
    ipc.handle('servers.join', (args) => implFor(core).join(args));
    ipc.handle('servers.forgetPassword', ({ serverId }) => implFor(core).forgetPassword(serverId));
}
