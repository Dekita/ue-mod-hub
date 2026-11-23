/**
 * Channel constants with no runtime dependencies, so the sandboxed preload stays tiny.
 * `contract.ts` re-exports these and type-checks EVENT_NAMES against the event map.
 */
export const IPC_INVOKE_CHANNEL = 'umh:invoke';
export const IPC_EVENT_CHANNEL = 'umh:event';

export const EVENT_NAMES = [
    'settings.changed',
    'games.changed',
    'catalog.changed',
    'mods.changed',
    'jobs.updated',
    'jobs.removed',
    'nexus.changed',
    'nxm.received',
    'logs.changed',
    'updater.changed',
    'window.maximized',
] as const;
