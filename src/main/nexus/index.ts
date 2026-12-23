/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/nexus/index.ts
* 
* Creates the Nexus service and re-exports its IPC handler registration.
* 
*/
import { app, net } from 'electron';
import { proxyGate } from '../settings/proxy';
import { createNexusServiceImpl } from './service';
import type { NexusDeps, NexusServiceImpl } from './service';

export type { NexusServiceImpl } from './service';

/** The full service: `core.nexus` is its small side, the nexus handlers use the rest. */
export function createNexusService(core: NexusDeps): NexusServiceImpl {
    // Chromium's network stack: uses the proxy chosen in App Options (the system's by default) and
    // the system's certificates, like the browser. Downloads use the same stack (net/electron-fetch.ts).
    // Each request waits for that proxy to be in place, and is refused while it could not be applied.
    const impl = createNexusServiceImpl(core, { appVersion: app.getVersion(), fetch: (input, init) => proxyGate.ready().then(() => net.fetch(input, init)) });
    app.on('will-quit', () => impl.flushCacheSync());
    return impl;
}

export { registerNexusHandlers } from './handlers';
