/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/base/container.ts
* 
* Creates the service container so services share one Core and read each other lazily after creation.
* 
* The service container. Services are created one after another but read each other lazily (games
* shows mod counts, mods resolves games…), so every service gets the same `Core` up front and the
* others are filled in as they are created. Reading one before it exists throws a clear error
* instead of hitting `undefined` somewhere far away.
* 
*/
import type { Core } from '../core';

type Base = Pick<Core, 'paths' | 'logger' | 'events' | 'gameLocks'>;
export type ServiceName = Exclude<keyof Core, keyof Base>;

const SERVICES: readonly ServiceName[] = ['jobs', 'settings', 'secrets', 'downloads', 'archives', 'games', 'modloader', 'nexus', 'mods'];

export interface Container {
    core: Core;
    provide<K extends ServiceName>(name: K, service: Core[K]): void;
    /** Throws unless every service has been provided (call once all are created). */
    assertComplete(): void;
}

export function createContainer(base: Base): Container {
    const services: Partial<Pick<Core, ServiceName>> = {};
    const core = { ...base } as Base & Partial<Pick<Core, ServiceName>>;
    for (const name of SERVICES) {
        Object.defineProperty(core, name, {
            enumerable: true,
            get() {
                const service = services[name];
                if (service === undefined) throw new Error(`core.${name} was used before it was created`);
                return service;
            },
        });
    }
    return {
        core: core as Core,
        provide(name, service) {
            if (services[name] !== undefined) throw new Error(`core.${name} was created twice`);
            (services as Record<ServiceName, unknown>)[name] = service;
        },
        assertComplete() {
            const missing = SERVICES.filter((name) => services[name] === undefined);
            if (missing.length > 0) throw new Error(`services not created: ${missing.join(', ')}`);
        },
    };
}
