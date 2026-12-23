/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/shared/contract.ts
* 
* Defines the complete IPC command and event surface between renderer and main with zod-validated
* arguments.
* 
* Rules:
*  - The renderer can only call commands listed here, with arguments validated by the zod schema.
*  - Games and mods are addressed by id. The renderer passes only two kinds of path: archives the
*    user picked or dropped (`mods.previewLocal`, `mods.installLocal`), which main only ever reads,
*    and a game install folder (`games.add`), which main validates as a game before it is managed
*    (and so before anything is ever written into it). Main never executes a renderer-given path.
*  - Adding a command = add its arg schema to `commandArgs`, its result type to `CommandResults`,
*    and a handler in the owning main module.
* 
*/
import { z } from 'zod';
import type { EVENT_NAMES as EventNamesList } from './channels';
import { COLLECTION_LIMITS } from './collections';
import type { IpcResponse } from './errors';
import { settingsPatchSchema } from './settings';
import { THEME_COLOUR_VARS } from './theme-colours';
import type {
    AppInfo,
    AvailableConfigResult,
    AvailableGameConfig,
    CachedArchive,
    DetectedGame,
    DroppedArchiveKind,
    LoaderUpdateInfo,
    ModMissingRequirements,
    RequirementStatus,
    GameArt,
    GameConfigArchiveInfo,
    GameConfigEditable,
    GameConfigFolder,
    GameDefinition,
    InstallTarget,
    InstalledMod,
    Job,
    JobRef,
    LocalArchivePreview,
    ModloaderKind,
    LogSnapshot,
    LogSource,
    ManagedGame,
    CollectionPlan,
    CollectionPublishPreview,
    CollectionSwitchOutcome,
    SavedCollection,
    ModUpdate,
    NexusFile,
    NexusFileContents,
    NexusBrowsePage,
    NexusMod,
    NexusModMedia,
    NexusCollectionRevision,
    NexusCollectionsPage,
    PlanDownloads,
    NexusState,
    NxmRequest,
    Settings,
    Ue4ssSettings,
    UpdaterState,
    VerifyReport,
} from './types';

// ───────────────────────── reusable schemas ─────────────────────────

const id = z.string().min(1).max(200);
const gameId = id;
/**
 * Mod keys inside one game: `nexus:<modId>` (the mod's main file), `nexus:<modId>:<fileId>` (another
 * file of the same mod page installed next to it), or `local:<slug>`.
 */
export const MOD_KEY_PATTERN = /^(nexus:\d+(:\d+)?|local:[a-z0-9][a-z0-9._-]{0,120})$/;
const modKey = z.string().regex(MOD_KEY_PATTERN);
const positiveInt = z.number().int().positive().max(2_147_483_647);
const none = z.void();
const gameKey = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/);
const hexColour = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const configDraft = z.strictObject({
    name: z.string().min(1).max(80),
    description: z.string().max(500),
    nexusSlug: z.string().max(64).regex(/^([a-z0-9][a-z0-9_-]*)?$/i),
    variant: z.enum(['game', 'demo', 'server']),
    platform: z.enum(['steam', 'epic', 'xbox']),
    projectRoot: z.string().min(1).max(260),
    exe: z.string().min(1).max(260),
    steamAppId: z.string().max(20).regex(/^\d*$/),
    launchViaSteam: z.boolean(),
    loaders: z.strictObject({ ue4ss: z.boolean(), dna: z.boolean() }),
    colours: z.strictObject(Object.fromEntries(THEME_COLOUR_VARS.map((name) => [name, hexColour])) as Record<(typeof THEME_COLOUR_VARS)[number], typeof hexColour>).nullable(),
});
const archivePath = z.string().min(1).max(1024);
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

/** Compile-time check that a schema accepts exactly the values of a union type, no more and no fewer. */
type Exactly<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Expect<T extends true> = T;
// The enums above restate unions from types.ts; these fail to compile when the two drift apart.
type _ModloaderKindsMatch = Expect<Exactly<z.infer<typeof modloaderKindSchema>, ModloaderKind>>;
type _InstallTargetsMatch = Expect<Exactly<z.infer<typeof installTargetSchema>, InstallTarget>>;

export { settingsPatchSchema };

const revealTargetSchema = z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('appLog') }),
    z.strictObject({ kind: z.literal('cache') }),
    z.strictObject({ kind: z.literal('game'), gameId }),
    z.strictObject({ kind: z.literal('pakMods'), gameId }),
    z.strictObject({ kind: z.literal('ue4ss'), gameId }),
    z.strictObject({ kind: z.literal('dna'), gameId }),
    z.strictObject({ kind: z.literal('gameConfigs') }),
]);

const logSourceSchema = z.enum(['app', 'ue4ss', 'dna']) satisfies z.ZodType<LogSource>;
const logRef = z.strictObject({ source: logSourceSchema, gameId: gameId.optional() });

/** A Nexus Mods collection's id in links. */
const collectionSlug = z.string().regex(/^(?=\w*[A-Za-z_])\w{1,40}$/);
const collectionSourceSchema = z.discriminatedUnion('kind', [
    /** Pasted JSON text. */
    z.strictObject({ kind: z.literal('json'), json: z.string().max(2_000_000) }),
    /** Main opens a file picker. */
    z.strictObject({ kind: z.literal('file') }),
    /** A collection published on Nexus Mods for the game: its slug, and a revision (null: the newest published). */
    z.strictObject({ kind: z.literal('nexus'), slug: collectionSlug, revision: positiveInt.nullable() }),
]);

const collectionName = z.string().min(1).max(COLLECTION_LIMITS.name);
/** What the user says about a collection being saved (main cleans it, see cleanInfo). */
const collectionInfoSchema = z.strictObject({
    name: collectionName,
    description: z.string().max(COLLECTION_LIMITS.description).optional(),
    author: z.string().max(COLLECTION_LIMITS.author).optional(),
    version: z.string().max(COLLECTION_LIMITS.version).optional(),
});

// ───────────────────────────── commands ─────────────────────────────

export const commandArgs = {
    // app
    'app.getInfo': none,
    'app.window': z.strictObject({ action: z.enum(['minimize', 'toggleMaximize', 'close']) }),
    /** Opens http(s) links in the OS browser. Anything else (steam://, file:, other protocols) is refused. */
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
    /** Re-reads every game config in the user's folder from disk. */
    'games.reloadCatalog': none,
    /** Scans store libraries for catalog games. */
    'games.detect': none,
    /** Adds a game by install folder (it must match one of the user's game configs). */
    'games.add': z.strictObject({ path: z.string().min(1).max(1024) }),
    /** Folder picker + add. Null when cancelled. */
    'games.pickAndAdd': none,
    'games.remove': z.strictObject({ gameId }),
    'games.setActive': z.strictObject({ gameId }),
    /** `vanilla` launches with every mod disabled for this session, then restores them. */
    'games.launch': z.strictObject({ gameId, vanilla: z.boolean().optional() }),

    // game configs (the user's games/<key> folders)
    /** Folder picker: a new config's starting draft for the picked game folder. Null when cancelled. */
    'gameConfigs.pickFolder': none,
    'gameConfigs.get': z.strictObject({ key: gameKey }),
    /** Saves a draft (new config when `key` is null); `addPath` then manages that folder as the game. Returns the key. */
    'gameConfigs.save': z.strictObject({ key: gameKey.nullable(), draft: configDraft, addPath: z.string().min(1).max(1024).optional() }),
    /** Picture picker: adds the picked image as the card or a background. Null when cancelled. */
    'gameConfigs.pickImage': z.strictObject({ key: gameKey, kind: z.enum(['card', 'background']) }),
    'gameConfigs.removeImage': z.strictObject({ key: gameKey, fileName: z.string().min(1).max(100) }),
    /** Archive picker + what it holds. Null when cancelled. */
    'gameConfigs.pickArchive': none,
    /** What a config archive holds (e.g. one dropped on the window). */
    'gameConfigs.inspectArchive': z.strictObject({ path: archivePath }),
    /** A dropped archive: a game config (has a game.json), a mod loader release or part, or a mod. */
    'gameConfigs.archiveKind': z.strictObject({ path: archivePath }),
    'gameConfigs.importArchive': z.strictObject({ path: archivePath, replace: z.boolean() }),
    /** Save dialog + zip of a config the user made. The saved path, or null when cancelled. */
    'gameConfigs.export': z.strictObject({ key: gameKey }),
    'gameConfigs.remove': z.strictObject({ key: gameKey }),
    /** The game configs anyone can get (the project's index), marked installed or not. */
    'gameConfigs.available': z.strictObject({ refresh: z.boolean().optional() }),
    /** Opens an available config's Nexus Mods page (no Premium), or downloads it and reports what it is. Installs nothing. */
    'gameConfigs.getAvailable': z.strictObject({ key: gameKey }),
    /** Installs the config `gameConfigs.getAvailable` downloaded. `replace` must be true to replace an installed one (the user was asked). */
    'gameConfigs.installAvailable': z.strictObject({ key: gameKey, replace: z.boolean() }),
    /** Drops the download `gameConfigs.getAvailable` made (the user said no). */
    'gameConfigs.discardAvailable': z.strictObject({ key: gameKey }),

    // mod loaders (UE4SS, DNA)
    /** Downloads from the first usable source and installs. `nxmToken` comes from an NxmRequest whose `modloaderKind` is set. */
    'modloader.install': z.strictObject({ gameId, kind: modloaderKindSchema, nxmToken: id.optional(), part: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/).optional() }),
    /** Installs a dropped loader archive (or, with `part`, one of the loader's parts). */
    'modloader.installFile': z.strictObject({ gameId, kind: modloaderKindSchema, archivePath, part: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/).optional() }),
    'modloader.uninstall': z.strictObject({ gameId, kind: modloaderKindSchema }),
    /** The game's loaders and parts the app installed, against what a reinstall would install now. */
    'modloader.checkUpdates': z.strictObject({ gameId }),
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
    /** The user's tracked mods for the game (needs the API key). */
    'nexus.tracked': z.strictObject({ gameId }),
    'nexus.mod': z.strictObject({ gameId, modId: positiveInt, refresh: z.boolean().optional() }),
    'nexus.files': z.strictObject({ gameId, modId: positiveInt, refresh: z.boolean().optional() }),
    /** The files inside one upload, from Nexus's contents preview (null when Nexus has none). */
    'nexus.fileContents': z.strictObject({ gameId, modId: positiveInt, fileId: positiveInt }),
    /** A page of the game's mods (API v3, with the key when there is one, so adult mods follow the user's Nexus setting): optional name search, sort, time range, cursor from the last page. */
    'nexus.browse': z.strictObject({
        gameId,
        query: z.string().max(100).optional(),
        sort: z.enum(['endorsements', 'downloads', 'new', 'updated']),
        period: z.enum(['1', '7', '14', '28', '365', 'all']),
        cursor: z.string().min(1).max(512).optional(),
    }),
    /** A mod's gallery, tags and category (API v3, with the key when there is one). */
    'nexus.media': z.strictObject({ gameId, modId: positiveInt }),
    /** A page of the collections published for the game on Nexus Mods (public API; adult ones only with the key): optional search, sort, where the page starts. */
    'nexus.collections': z.strictObject({ gameId, query: z.string().max(100).optional(), sort: z.enum(['endorsements', 'downloads', 'updated']), offset: z.number().int().min(0).max(2000).optional() }),
    /** One revision of a Nexus Mods collection (null: the newest published), by the game's Nexus domain: a link may be for a game the app does not manage. */
    'nexus.collection': z.strictObject({ gameSlug: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/), slug: collectionSlug, revision: positiveInt.nullable() }),

    // mods
    'mods.list': z.strictObject({ gameId }),
    /** Downloads (if not cached) and installs. `nxmToken` comes from an NxmRequest. Replaces an older install of the same mod. */
    /**
     * `alongside` keeps the mod's installed main file and adds this one next to it instead of replacing it.
     * `replaces` (an update) puts the file in place of exactly that installed mod of the same page, whatever the new file is called.
     */
    'mods.installNexus': z.strictObject({ gameId, modId: positiveInt, fileId: positiveInt, nxmToken: id.optional(), alongside: z.boolean().optional(), replaces: modKey.optional() }),
    /** File picker for a local archive. Null when cancelled. */
    'mods.pickLocalArchive': none,
    'mods.previewLocal': z.strictObject({ gameId, archivePath: z.string().min(1).max(1024), target: installTargetSchema.optional() }),
    'mods.installLocal': z.strictObject({
        gameId,
        archivePath: z.string().min(1).max(1024),
        name: z.string().min(1).max(120).optional(),
        target: installTargetSchema.optional(),
        /** The choice made in the dialog for files the hub already manages (skip unless true). */
        overwriteManaged: z.boolean().optional(),
    }),
    'mods.uninstall': z.strictObject({ gameId, modKey }),
    'mods.setEnabled': z.strictObject({ gameId, modKey, enabled: z.boolean() }),
    'mods.setAllEnabled': z.strictObject({ gameId, enabled: z.boolean() }),
    /** The collections saved in the app for the game. */
    'mods.collections': z.strictObject({ gameId }),
    /** Saves the game's mods as they are now as a collection (replacing one of the same name). */
    'mods.saveCollection': z.strictObject({ gameId, info: collectionInfoSchema }),
    /** Saves the game's mods as they are now into the collection of that name, keeping what it says about itself. */
    'mods.updateCollection': z.strictObject({ gameId, name: collectionName }),
    'mods.deleteCollection': z.strictObject({ gameId, name: collectionName }),
    /**
     * Switches to a saved collection. When every mod it switches on is installed, mods are turned on and
     * off at once; otherwise nothing changes and the plan to preview comes back (apply it with mods.applyPlan).
     */
    'mods.switchCollection': z.strictObject({ gameId, name: collectionName }),
    'mods.verify': z.strictObject({ gameId, modKey: modKey.optional() }),
    /** Re-installs the mod's files from its cached archive. */
    'mods.repair': z.strictObject({ gameId, modKey }),
    'mods.checkUpdates': z.strictObject({ gameId }),
    /** The requirements a Nexus mod lists, checked against the game (no Nexus key needed). */
    'mods.requirements': z.strictObject({ gameId, modId: positiveInt, refresh: z.boolean().optional() }),
    /** Installed mods of the game whose listed requirements are not installed. */
    'mods.missingRequirements': z.strictObject({ gameId }),
    /** A saved collection as the text of a collection file (its mods from Nexus Mods; the others stay out). */
    'mods.exportCollection': z.strictObject({ gameId, name: collectionName }),
    /** What publishing a saved collection to Nexus Mods would send, to confirm first. Nothing is created or uploaded. */
    'mods.publishPreview': z.strictObject({ gameId, name: collectionName }),
    /** Uploads a saved collection to Nexus Mods and creates a draft there: a new collection, or a new revision of the one it was published as. */
    'mods.publishCollection': z.strictObject({ gameId, name: collectionName }),
    /** Save dialog + write. False when cancelled. */
    'mods.saveCollectionToFile': z.strictObject({ gameId, name: collectionName }),
    /** Works out what applying a collection from a file, pasted text or Nexus Mods would do. Nothing changes on disk. Null when a file picker is cancelled. */
    'mods.planCollection': z.strictObject({ gameId, source: collectionSourceSchema }),
    /** Downloads everything first, then installs, switches and (when asked) removes. `skipBlocked` applies the rest when some items are blocked. */
    /** `skipOptional` leaves out the mods the collection marks optional. */
    'mods.applyPlan': z.strictObject({ planId: id, removeUnlisted: z.boolean(), skipBlocked: z.boolean().optional(), skipOptional: z.boolean().optional() }),
    /**
     * Starts taking "Mod Manager Download" links for the plan's files the account cannot download directly: each is
     * downloaded without a prompt and `mods.planDownloads` says so. Returns where each file stands.
     */
    'mods.watchPlan': z.strictObject({ planId: id }),
    /** Stops that (the preview was closed). What was downloaded stays in the cache. */
    'mods.unwatchPlan': z.strictObject({ planId: id }),
    'mods.cacheList': none,
    'mods.cacheDelete': z.strictObject({ archiveId: id }),
    /** Deletes cached archives that no installed mod uses. Returns bytes freed. */
    /** Deletes unused downloads: every game's, or only `gameKey`'s. */
    'mods.cacheClearUnused': z.strictObject({ gameKey: z.string().min(1).max(40).optional() }).optional(),

    // jobs
    'jobs.list': none,
    'jobs.cancel': z.strictObject({ jobId: id }),
    /** The user's choice for a job's open question (Job.question). */
    'jobs.answer': z.strictObject({ jobId: id, questionId: id, choice: z.string().min(1).max(40) }),
    /** Removes a finished job from the list. */
    'jobs.dismiss': z.strictObject({ jobId: id }),

    // nxm links
    /**
     * Links waiting for the user's decision (covers links that launched the app). A link stays until its
     * download succeeded, the user dismissed it or it expired; it is not listed while it downloads.
     */
    'nxm.pending': none,
    /** The user does not want the link. */
    'nxm.dismiss': z.strictObject({ token: id }),
    /** Downloads the link's file and reports what game config it is and what it would download and overwrite. Installs nothing. */
    'nxm.inspectGameConfig': z.strictObject({ token: id }),
    /** Installs the link's file as a game config. `replace` must be true to replace that game's installed config (the user was asked). */
    'nxm.installGameConfig': z.strictObject({ token: id, replace: z.boolean() }),
    /** Drops the download `nxm.inspectGameConfig` made (the user said no). */
    'nxm.discardGameConfig': z.strictObject({ token: id }),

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

    'gameConfigs.pickFolder': GameConfigFolder | null;
    'gameConfigs.get': GameConfigEditable;
    'gameConfigs.save': string;
    'gameConfigs.pickImage': GameArt | null;
    'gameConfigs.removeImage': GameArt;
    'gameConfigs.pickArchive': GameConfigArchiveInfo | null;
    'gameConfigs.inspectArchive': GameConfigArchiveInfo;
    'gameConfigs.archiveKind': DroppedArchiveKind;
    'gameConfigs.importArchive': GameConfigArchiveInfo;
    'gameConfigs.export': string | null;
    'gameConfigs.remove': void;
    'gameConfigs.available': AvailableGameConfig[];
    'gameConfigs.getAvailable': AvailableConfigResult;
    'gameConfigs.installAvailable': GameConfigArchiveInfo;
    'gameConfigs.discardAvailable': void;

    'modloader.install': JobRef;
    'modloader.installFile': JobRef;
    'modloader.uninstall': void;
    'modloader.checkUpdates': LoaderUpdateInfo[];
    'modloader.getSettings': Ue4ssSettings;
    'modloader.setSettings': Ue4ssSettings;

    'nexus.state': NexusState;
    'nexus.setApiKey': NexusState;
    'nexus.clearApiKey': NexusState;
    'nexus.tracked': NexusMod[];
    'nexus.mod': NexusMod;
    'nexus.files': NexusFile[];
    'nexus.fileContents': NexusFileContents | null;
    'nexus.browse': NexusBrowsePage;
    'nexus.media': NexusModMedia;
    'nexus.collections': NexusCollectionsPage;
    'nexus.collection': NexusCollectionRevision;

    'mods.list': InstalledMod[];
    'mods.installNexus': JobRef;
    'mods.pickLocalArchive': string | null;
    'mods.previewLocal': LocalArchivePreview;
    'mods.installLocal': JobRef;
    'mods.uninstall': void;
    'mods.setEnabled': void;
    'mods.setAllEnabled': void;
    'mods.collections': SavedCollection[];
    'mods.saveCollection': SavedCollection[];
    'mods.updateCollection': SavedCollection[];
    'mods.deleteCollection': SavedCollection[];
    'mods.switchCollection': CollectionSwitchOutcome;
    'mods.verify': VerifyReport[];
    'mods.repair': JobRef;
    'mods.checkUpdates': ModUpdate[];
    'mods.requirements': RequirementStatus[];
    'mods.missingRequirements': ModMissingRequirements[];
    'mods.exportCollection': { json: string };
    'mods.publishPreview': CollectionPublishPreview;
    'mods.publishCollection': JobRef;
    'mods.saveCollectionToFile': boolean;
    'mods.planCollection': CollectionPlan | null;
    'mods.applyPlan': JobRef;
    'mods.watchPlan': PlanDownloads;
    'mods.unwatchPlan': void;
    'mods.cacheList': CachedArchive[];
    'mods.cacheDelete': void;
    'mods.cacheClearUnused': { freedBytes: number };

    'jobs.list': Job[];
    'jobs.cancel': void;
    'jobs.answer': void;
    'jobs.dismiss': void;

    'nxm.pending': NxmRequest[];
    'nxm.dismiss': void;
    'nxm.inspectGameConfig': GameConfigArchiveInfo;
    'nxm.installGameConfig': GameConfigArchiveInfo;
    'nxm.discardGameConfig': void;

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
    /** A file a collection preview waits for started downloading, arrived or failed (see `mods.watchPlan`). */
    'mods.planDownloads': PlanDownloads;
    'jobs.updated': Job;
    'jobs.removed': { jobId: string };
    'nexus.changed': NexusState;
    /** A link arrived, or the download of one failed and it waits for the user again (same token). */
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
