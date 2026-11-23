import type { Core, ServersService } from '../core';
import { attachServersImpl } from './handlers';
import { createServersServiceImpl } from './service';

export function createServersService(core: Core): ServersService {
    const impl = createServersServiceImpl(core);
    attachServersImpl(core, impl);
    return impl;
}

export { registerServersHandlers } from './handlers';
