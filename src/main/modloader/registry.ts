import type { Core } from '../core';
import type { ModloaderManager } from './service';

const managers = new WeakMap<Core, ModloaderManager>();

export function setModloaderManager(core: Core, manager: ModloaderManager): void {
    managers.set(core, manager);
}

/** The full manager behind `core.modloader` (handlers need commands that are not on ModloaderService). */
export function modloaderManagerOf(core: Core): ModloaderManager {
    const manager = managers.get(core);
    if (!manager) throw new Error('modloader service has not been created for this core');
    return manager;
}
