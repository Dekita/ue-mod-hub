import type { Core, ModsService } from '../core';
import type { IpcRouter } from '../ipc';
import { registerHandlers } from './handlers';
import { createFullModsService } from './service';
import type { FullModsService } from './service';

/** The handlers need more than the `ModsService` interface exposes; keep the full instance per container. */
const instances = new WeakMap<Core, FullModsService>();

export function createModsService(core: Core): ModsService {
    const service = createFullModsService(core);
    instances.set(core, service);
    return service;
}

/** Handlers: mods.* */
export function registerModsHandlers(ipc: IpcRouter, core: Core): void {
    let service = instances.get(core);
    if (!service) {
        service = createFullModsService(core);
        instances.set(core, service);
    }
    registerHandlers(ipc, core, service);
}
