/**
 * The complete IPC surface between renderer and main.
 *
 * Rules:
 *  - The renderer can only call commands listed here, with arguments validated by the zod schema.
 *  - The renderer never passes filesystem paths that main then writes to or executes. Games and
 *    mods are addressed by id; the only path arguments are archives the user picked or dropped,
 *    which main only ever reads.
 *  - Adding a command = add its arg schema to `commandArgs`, its result type to `CommandResults`,
 *    and a handler in the owning main module.
 */
import { z } from 'zod';
import type { EVENT_NAMES as EventNamesList } from './channels';
import type { IpcResponse } from './errors';
import { TEXT_SIZES, isFontChoice } from './fonts';
import type {
    AppInfo,
    CachedArchive,
    DetectedGame,
    GameDefinition,
    InstalledMod,
    Job,
    JobRef,
    LocalArchivePreview,
    LogSnapshot,
    LogSource,
    ManagedGame,
    ModListPlan,
    ModUpdate,
    NexusFile,
    NexusMod,
    NexusState,
    NxmRequest,
    ServerEntry,
    Settings,
    Ue4ssSettings,
    UpdaterState,
    VerifyReport,
} from './types';

// ───────────────────────── reusable schemas ─────────────────────────

const id = z.string().min(1).max(200);
const gameId = id;
const modKey = z.string().regex(/^(nexus:\d+|local:[a-z0-9][a-z0-9._-]{0,120})$/);
const positiveInt = z.number().int().positive().max(2_147_483_647);
const none = z.void();
export const modloaderKindSchema = z.enum(['ue4ss', 'dna']);

export const installTargetSchema = z.enum([
    'auto',
    'gameRoot',
    'projectRoot',
    'binaries',
    'content',
    'paks',
    'pakMods',
    'logicMods',
    'ue4ssMods',
    'dnaMods',
    'dnaPatches',
    'movies',
    'splash',
]);

export const settingsPatchSchema = z.strictObject({
    locale: z.string().min(2).max(16).optional(),
    appearance: z
        .strictObject({
            theme: z.string().min(1).max(64),
            background: z.string().min(1).max(64).nullable(),
            backgroundOpacity: z.number().min(0).max(1),
            textFont: z.string().max(80).refine((v) => isFontChoice(v, 'text'), 'not a font choice'),
            headingFont: z.string().max(80).refine((v) => isFontChoice(v, 'heading'), 'not a font choice'),
            textSize: z.enum(TEXT_SIZES),
        })
        .partial()
        .optional(),
    startup: z
        .strictObject({ launchAtLogin: z.boolean(), startMinimized: z.boolean(), minimizeToTray: z.boolean() })
        .partial()
        .optional(),
    integrations: z.strictObject({ nxmLinks: z.boolean(), discordRpc: z.boolean() }).partial().optional(),
    updates: z.strictObject({ auto: z.boolean() }).partial().optional(),
    devtools: z.boolean().optional(),
    onboarded: z.boolean().optional(),
});

const revealTargetSchema = z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('appLog') }),
    z.strictObject({ kind: z.literal('cache') }),
    z.strictObject({ kind: z.literal('game'), gameId }),
    z.strictObject({ kind: z.literal('pakMods'), gameId }),
    z.strictObject({ kind: z.literal('ue4ss'), gameId }),
    z.strictObject({ kind: z.literal('dna'), gameId }),
    z.strictObject({ kind: z.literal('gameConfigs') }),
]);

const logSourceSchema = z.enum(['app', 'ue4ss']) satisfies z.ZodType<LogSource>;
const logRef = z.strictObject({ source: logSourceSchema, gameId: gameId.optional() });

const modListSourceSchema = z.discriminatedUnion('kind', [
    /** Pasted JSON text. */
    z.strictObject({ kind: z.literal('json'), json: z.string().max(2_000_000) }),
    /** Main opens a file picker. */
    z.strictObject({ kind: z.literal('file') }),
    /** Required mods of a listed server. */
    z.strictObject({ kind: z.literal('server'), serverId: id, includeOptional: z.boolean().optional() }),
]);

// ───────────────────────────── commands ─────────────────────────────

export const commandArgs = {
    // app
    'app.getInfo': none,
    'app.window': z.strictObject({ action: z.enum(['minimize', 'toggleMaximize', 'close']) }),
    /** Opens http(s) links (and steam:// store links) in the OS browser. Anything else is refused. */
    'app.openExternal': z.strictObject({ url: z.string().max(2048) }),
    'app.reveal': z.strictObject({ target: revealTargetSchema }),
    'app.toggleDevtools': none,
    'app.userCount': none,

    // settings
    'settings.get': none,
    'settings.update': z.strictObject({ patch: settingsPatchSchema }),
    /** Opens a folder picker; returns the new settings, or null when cancelled. */
    'settings.pickCacheDir': none,

    // games
    'games.catalog': none,
    'games.list': none,
    /** Re-reads every game config (built-in and the user's folder) from disk. */
    'games.reloadCatalog': none,
    /** Scans store libraries for catalog games. */
    'games.detect': none,
    /** Adds a game by install folder. `custom` allows unknown Unreal games. */
    'games.add': z.strictObject({
        path: z.string().min(1).max(1024),
        custom: z.strictObject({ name: z.string().min(1).max(80), nexusSlug: z.string().max(80).nullable() }).optional(),
    }),
    /** Folder picker + add. Null when cancelled. */
    'games.pickAndAdd': none,
    'games.remove': z.strictObject({ gameId }),
    'games.setActive': z.strictObject({ gameId }),
    /** `vanilla` launches with every mod disabled for this session, then restores them. */
    'games.launch': z.strictObject({ gameId, vanilla: z.boolean().optional() }),

    // mod loaders (UE4SS, DNA)
    /** Downloads from the first usable source and installs. `nxmToken` comes from an NxmRequest whose `modloaderKind` is set. */
    'modloader.install': z.strictObject({ gameId, kind: modloaderKindSchema, nxmToken: id.optional() }),
    'modloader.uninstall': z.strictObject({ gameId, kind: modloaderKindSchema }),
    /** UE4SS only. */
    'modloader.getSettings': z.strictObject({ gameId }),
    'modloader.setSettings': z.strictObject({
        gameId,
        /** Keyed "Section.Key". */
        values: z.record(z.string().regex(/^[\w ]+\.[\w ]+$/), z.union([z.string().max(512), z.number(), z.boolean()])),
    }),

    // nexus
    'nexus.state': none,
    'nexus.setApiKey': z.strictObject({ key: z.string().min(8).max(512) }),
    'nexus.clearApiKey': none,
    'nexus.feed': z.strictObject({ gameId, feed: z.enum(['trending', 'latestAdded', 'latestUpdated', 'tracked']) }),
    'nexus.mod': z.strictObject({ gameId, modId: positiveInt, refresh: z.boolean().optional() }),
    'nexus.files': z.strictObject({ gameId, modId: positiveInt, refresh: z.boolean().optional() }),
    'nexus.search': z.strictObject({ gameId, query: z.string().min(1).max(100), offset: z.number().int().min(0).max(10_000).optional() }),

    // mods
    'mods.list': z.strictObject({ gameId }),
    /** Downloads (if not cached) and installs. `nxmToken` comes from an NxmRequest. Replaces an older install of the same mod. */
    'mods.installNexus': z.strictObject({ gameId, modId: positiveInt, fileId: positiveInt, nxmToken: id.optional() }),
    /** File picker for a local archive. Null when cancelled. */
    'mods.pickLocalArchive': none,
    'mods.previewLocal': z.strictObject({ gameId, archivePath: z.string().min(1).max(1024), target: installTargetSchema.optional() }),
    'mods.installLocal': z.strictObject({
        gameId,
        archivePath: z.string().min(1).max(1024),
        name: z.string().min(1).max(120).optional(),
        target: installTargetSchema.optional(),
    }),
    'mods.uninstall': z.strictObject({ gameId, modKey }),
    'mods.setEnabled': z.strictObject({ gameId, modKey, enabled: z.boolean() }),
    'mods.setAllEnabled': z.strictObject({ gameId, enabled: z.boolean() }),
    'mods.verify': z.strictObject({ gameId, modKey: modKey.optional() }),
    /** Re-installs the mod's files from its cached archive. */
    'mods.repair': z.strictObject({ gameId, modKey }),
    'mods.checkUpdates': z.strictObject({ gameId }),
    'mods.exportList': z.strictObject({ gameId }),
    /** Save dialog + write. False when cancelled. */
    'mods.saveListToFile': z.strictObject({ gameId }),
    /** Works out what applying a list would do. Nothing changes on disk. Null when a file picker is cancelled. */
    'mods.planList': z.strictObject({ gameId, source: modListSourceSchema }),
    /** Downloads everything first, then swaps. `skipBlocked` applies the rest when some items are blocked. */
    'mods.applyPlan': z.strictObject({ planId: id, removeUnlisted: z.boolean(), skipBlocked: z.boolean().optional() }),
    'mods.cacheList': none,
    'mods.cacheDelete': z.strictObject({ archiveId: id }),
    /** Deletes cached archives that no installed mod uses. Returns bytes freed. */
    'mods.cacheClearUnused': none,

    // jobs
    'jobs.list': none,
    'jobs.cancel': z.strictObject({ jobId: id }),
    /** Removes a finished job from the list. */
    'jobs.dismiss': z.strictObject({ jobId: id }),

    // nxm links
    /** Links received that the renderer has not handled yet (covers links that launched the app). */
    'nxm.pending': none,
    'nxm.dismiss': z.strictObject({ token: id }),

    // servers
    'servers.list': z.strictObject({ gameId, refresh: z.boolean().optional() }),
    'servers.join': z.strictObject({ gameId, serverId: id, password: z.string().max(256).optional(), remember: z.boolean().optional() }),
    'servers.forgetPassword': z.strictObject({ serverId: id }),

    // logs
    'logs.read': logRef,
    /** Start/stop `logs.changed` events for a source. */
    'logs.watch': logRef,
    'logs.unwatch': logRef,

    // updater
    'updater.state': none,
    'updater.check': none,
    'updater.install': none,
} as const satisfies Record<string, z.ZodType>;

export interface CommandResults {
    'app.getInfo': AppInfo;
    'app.window': { maximized: boolean };
    'app.openExternal': void;
    'app.reveal': void;
    'app.toggleDevtools': void;
    'app.userCount': number | null;

    'settings.get': Settings;
    'settings.update': Settings;
    'settings.pickCacheDir': Settings | null;

    'games.catalog': GameDefinition[];
    'games.list': ManagedGame[];
    'games.reloadCatalog': GameDefinition[];
    'games.detect': DetectedGame[];
    'games.add': ManagedGame;
    'games.pickAndAdd': ManagedGame | null;
    'games.remove': void;
    'games.setActive': void;
    'games.launch': void;

    'modloader.install': JobRef;
    'modloader.uninstall': void;
    'modloader.getSettings': Ue4ssSettings;
    'modloader.setSettings': Ue4ssSettings;

    'nexus.state': NexusState;
    'nexus.setApiKey': NexusState;
    'nexus.clearApiKey': NexusState;
    'nexus.feed': NexusMod[];
    'nexus.mod': NexusMod;
    'nexus.files': NexusFile[];
    'nexus.search': { mods: NexusMod[]; total: number };

    'mods.list': InstalledMod[];
    'mods.installNexus': JobRef;
    'mods.pickLocalArchive': string | null;
    'mods.previewLocal': LocalArchivePreview;
    'mods.installLocal': JobRef;
    'mods.uninstall': void;
    'mods.setEnabled': void;
    'mods.setAllEnabled': void;
    'mods.verify': VerifyReport[];
    'mods.repair': JobRef;
    'mods.checkUpdates': ModUpdate[];
    'mods.exportList': { json: string };
    'mods.saveListToFile': boolean;
    'mods.planList': ModListPlan | null;
    'mods.applyPlan': JobRef;
    'mods.cacheList': CachedArchive[];
    'mods.cacheDelete': void;
    'mods.cacheClearUnused': { freedBytes: number };

    'jobs.list': Job[];
    'jobs.cancel': void;
    'jobs.dismiss': void;

    'nxm.pending': NxmRequest[];
    'nxm.dismiss': void;

    'servers.list': ServerEntry[];
    'servers.join': void;
    'servers.forgetPassword': void;

    'logs.read': LogSnapshot;
    'logs.watch': void;
    'logs.unwatch': void;

    'updater.state': UpdaterState;
    'updater.check': void;
    'updater.install': void;
}

export type CommandName = keyof typeof commandArgs;
export type CommandArgs<K extends CommandName> = z.input<(typeof commandArgs)[K]>;
export type CommandResult<K extends CommandName> = CommandResults[K];

// Compile-time guard: every command has a result type and vice versa.
type _AssertSameKeys = [CommandName] extends [keyof CommandResults]
    ? [keyof CommandResults] extends [CommandName]
        ? true
        : never
    : never;
const _assertSameKeys: _AssertSameKeys = true;
void _assertSameKeys;

export const COMMAND_NAMES = Object.keys(commandArgs) as CommandName[];

// ────────────────────────────── events ──────────────────────────────

/** Main → renderer push events. */
export interface AppEvents {
    'settings.changed': Settings;
    'games.changed': ManagedGame[];
    /** Game configs were reloaded. */
    'catalog.changed': GameDefinition[];
    /** Installed mods of a game changed. */
    'mods.changed': { gameId: string };
    'jobs.updated': Job;
    'jobs.removed': { jobId: string };
    'nexus.changed': NexusState;
    'nxm.received': NxmRequest;
    'logs.changed': { source: LogSource; gameId: string | null };
    'updater.changed': UpdaterState;
    'window.maximized': { maximized: boolean };
}

export type EventName = keyof AppEvents;

// Compile-time guard: EVENT_NAMES lists exactly the events above.
type _ListedEvent = (typeof EventNamesList)[number];
const _assertEvents: [EventName] extends [_ListedEvent] ? ([_ListedEvent] extends [EventName] ? true : never) : never = true;
void _assertEvents;

export { EVENT_NAMES, IPC_EVENT_CHANNEL, IPC_INVOKE_CHANNEL } from './channels';

/** The API object exposed on `window.api` by the preload script. */
export interface PreloadApi {
    /**
     * Resolves with the wire response and never rejects for command failures: Electron's context
     * bridge only carries an Error's message, so an error code thrown here would be lost.
     * Use `call()` from the renderer's lib/api.ts, which unwraps this and throws a typed ApiError.
     */
    invoke<K extends CommandName>(
        command: K,
        ...args: CommandArgs<K> extends void ? [] : [CommandArgs<K>]
    ): Promise<IpcResponse<CommandResult<K>>>;
    /** Subscribes to an event; returns the unsubscribe function. */
    on<E extends EventName>(event: E, listener: (payload: AppEvents[E]) => void): () => void;
    /** Absolute path of a File dropped onto the window (drag & drop of mod archives). */
    pathForFile(file: unknown): string;
}
