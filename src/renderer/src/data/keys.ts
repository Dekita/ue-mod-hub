/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/data/keys.ts
* 
* Defines react-query keys, stale times and event-backed command lists for every IPC command.
* 
*/
import type { CommandArgs, CommandName } from '@shared/contract';

/**
 * Every react-query key used for commands lives here.
 *   ['cmd', command]          void commands, and the prefix for "all variants of a command"
 *   ['cmd', command, args]    commands with arguments
 */
export const queryKeys = {
    /** Prefix matching every cached variant of a command (use for invalidation). */
    all: <K extends CommandName>(command: K) => ['cmd', command] as const,
    /** Exact key of one command + args. */
    command: <K extends CommandName>(command: K, args?: CommandArgs<K>) =>
        (args === undefined ? ['cmd', command] : ['cmd', command, args]) as readonly unknown[],
};

/** Commands whose data main pushes through events; their cache never goes stale on its own. */
export const EVENT_BACKED: ReadonlySet<CommandName> = new Set<CommandName>([
    'app.getInfo',
    'settings.get',
    'games.catalog',
    'games.list',
    'mods.list',
    'jobs.list',
    'nexus.state',
    'updater.state',
    'logs.read',
]);

/** Update checks hit the Nexus API: one result is kept this long, wherever it is read (Play, Installed, the startup check). */
export const UPDATE_CHECK_STALE_MS = 15 * 60_000;

/** Stale times (ms) for other cached reads. */
export const STALE_TIMES: Partial<Record<CommandName, number>> = {
    'nexus.tracked': 5 * 60_000,
    'nexus.mod': 10 * 60_000,
    'nexus.files': 10 * 60_000,
    'nexus.media': 30 * 60_000,
    // An upload never changes once it is on Nexus.
    'nexus.fileContents': Infinity,
    'app.userCount': 10 * 60_000,
    'mods.cacheList': 30_000,
    'mods.checkUpdates': UPDATE_CHECK_STALE_MS,
    'games.detect': 0,
};
