import { app } from 'electron';
import type { Core, NexusService } from '../core';
import { attachNexusImpl } from './handlers';
import { createNexusServiceImpl } from './service';

export function createNexusService(core: Core): NexusService {
    const impl = createNexusServiceImpl(core, { appVersion: app.getVersion() });
    attachNexusImpl(core, impl);
    app.on('will-quit', () => impl.flushCacheSync());
    return impl;
}

export { registerNexusHandlers } from './handlers';
