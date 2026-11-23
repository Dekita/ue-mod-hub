import type { Core, ModloaderService } from '../core';
import { setModloaderManager } from './registry';
import { createModloaderManager } from './service';

export { registerModloaderHandlers } from './handlers';

export function createModloaderService(core: Core): ModloaderService {
    const manager = createModloaderManager(core);
    setModloaderManager(core, manager);
    return manager;
}
