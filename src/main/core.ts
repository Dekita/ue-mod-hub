/**
 * Service interfaces of the main process.
 *
 * Every module implements its interface and receives the whole `Core` so it can call the others.
 * Modules must not call other services while being constructed (the container is filled in order);
 * use them only from methods.
 */
import type { AppEvents, EventName } from '@shared/contract';
import type {
    ArchiveEntry,
    CachedArchive,
    GameDefinition,
    InstalledMod,
    Job,
    JobKind,
    JobLogLine,
    JobRef,
    ManagedGame,
    ModListPlan,
    ModloaderKind,
    ModloaderSpec,
    ModloaderStatus,
    NexusFile,
    NexusMod,
    NexusState,
    NxmRequest,
    PlatformTarget,
    Settings,
    SettingsPatch,
} from '@shared/types';

// ───────────────────────────── basics ─────────────────────────────

export interface Logger {
    debug(message: string, meta?: unknown): void;
    info(message: string, meta?: unknown): void;
    warn(message: string, meta?: unknown): void;
    error(message: string, meta?: unknown): void;
    /** Logger that prefixes messages with a scope, e.g. "mods". */
    child(scope: string): Logger;
}

export interface AppPaths {
    /** Electron userData dir. */
    userData: string;
    /** App log file. */
    logFile: string;
    /** Persistent state owned by the app (settings.json, manifests index, nexus cache…). */
    stateDir: string;
    /** Scratch space for staging extractions. Safe to wipe on startup. */
    tempDir: string;
    /** Bundled read-only resources (app-mods etc.): process.resourcesPath when packaged, <repo>/resources in dev. */
    resourcesDir: string;
    /** The user's game-config folder (<userData>/games): per-game folders that add or override game definitions. */
    gameConfigsDir: string;
    /** Default mod archive cache: <documents>/ModHubCache. */
    defaultCacheDir: string;
}

/** Pushes events to every renderer window. */
export interface EventBus {
    emit<E extends EventName>(event: E, payload: AppEvents[E]): void;
}

// ───────────────────────────── jobs ─────────────────────────────

export interface JobContext {
    readonly jobId: string;
    /** Aborted when the user cancels. Long operations must honour it and throw AppError('CANCELLED'). */
    readonly signal: AbortSignal;
    /** fraction 0..1 or null for indeterminate. Throttled internally, call as often as you like. */
    progress(fraction: number | null, detail?: string): void;
    log(text: string, level?: JobLogLine['level']): void;
    /** Throws AppError('CANCELLED') if the job was cancelled. */
    throwIfCancelled(): void;
}

export interface JobSpec {
    kind: JobKind;
    modloaderKind?: ModloaderKind | null;
    title: string;
    gameId?: string | null;
    cancellable?: boolean;
}

export interface JobsService {
    /** Starts a job. `done` settles with the task's result/error; the job record tracks state for the UI. */
    start<T>(spec: JobSpec, task: (ctx: JobContext) => Promise<T>): { ref: JobRef; done: Promise<T> };
    list(): Job[];
    cancel(jobId: string): void;
    dismiss(jobId: string): void;
}

// ─────────────────────────── settings ───────────────────────────

export interface SettingsService {
    get(): Settings;
    update(patch: SettingsPatch): Settings;
    setCacheDir(dir: string): Settings;
    setActiveGame(gameId: string | null): Settings;
    /** Called after every change with (next, previous). Returns unsubscribe. */
    onChange(listener: (next: Settings, previous: Settings) => void): () => void;
}

/** Secrets are encrypted at rest with Electron safeStorage and never sent to the renderer. */
export interface SecretsService {
    getNexusKey(): string | null;
    setNexusKey(key: string | null): void;
    getServerPassword(serverId: string): string | null;
    setServerPassword(serverId: string, password: string | null): void;
}

// ───────────────────────────── games ─────────────────────────────

/** Absolute paths of one managed game install. */
export interface GamePaths {
    /** Install dir. */
    root: string;
    exe: string;
    /** <root>/<projectRoot> */
    project: string;
    /** <project>/Binaries/Win64 (WinGDK for xbox) */
    binaries: string;
    content: string;
    paks: string;
    /** <paks>/~mods */
    pakMods: string;
    /** <paks>/LogicMods */
    logicMods: string;
    movies: string;
    splash: string;
    /** Folder containing UE4SS-settings.ini and Mods/: `binaries`, or `binaries/ue4ss` for the newer layout. */
    ue4ssRoot: string;
    /** <ue4ssRoot>/Mods */
    ue4ssMods: string;
    /** <project>/DNA — the DNA:UE loader's folder. */
    dnaRoot: string;
    /** <dnaRoot>/Mods */
    dnaMods: string;
    /** <dnaRoot>/Patches */
    dnaPatches: string;
}

export interface ResolvedGame {
    id: string;
    gameKey: string;
    name: string;
    nexusSlug: string | null;
    definition: GameDefinition;
    target: PlatformTarget;
    platform: ManagedGame['platform'];
    variant: ManagedGame['variant'];
    /** Loaders this game supports (empty when none). */
    modloaderSpecs: ModloaderSpec[];
    paths: GamePaths;
}

export interface GamesService {
    list(): Promise<ManagedGame[]>;
    /** The current game catalog (built-in plus the user's configs; custom games are not in it). */
    catalog(): GameDefinition[];
    /** Throws GAME_NOT_FOUND for unknown ids and GAME_INVALID when the folder no longer validates. */
    resolve(gameId: string): Promise<ResolvedGame>;
    /** Managed game for a Nexus game domain (prefers the active game). */
    findByNexusSlug(slug: string): Promise<ManagedGame | null>;
    /** Starts the game (store link or exe). `vanilla` runs it with every mod disabled and restores them afterwards. */
    launch(gameId: string, options?: { vanilla?: boolean }): Promise<void>;
    /** Re-reads state and emits `games.changed` (call after mod/modloader changes that affect counts/status). */
    refresh(): Promise<void>;
}

export interface ModloaderService {
    /** One status per loader the game supports. Never throws for a broken game folder. */
    status(game: ResolvedGame): Promise<ModloaderStatus[]>;
    /** Copies the helper mods bundled with the app (server auto-join support) into the game. Returns files placed; 0 when the game has none. */
    installAppMods(game: ResolvedGame): Promise<number>;
}

// ───────────────────────────── nexus ─────────────────────────────

export interface NexusService {
    state(): NexusState;
    getMod(gameSlug: string, modId: number, options?: { refresh?: boolean }): Promise<NexusMod>;
    getFiles(gameSlug: string, modId: number, options?: { refresh?: boolean }): Promise<NexusFile[]>;
    /**
     * Resolves a CDN download URL. Without `nxm` this needs a Premium account
     * (throws NEXUS_PREMIUM_REQUIRED otherwise). Never cached, never logged.
     */
    getDownloadUrl(gameSlug: string, modId: number, fileId: number, nxm?: { key: string; expires: number }): Promise<string>;
    /** Looks up and consumes the secret part of an NxmRequest. Null when unknown/expired. */
    takeNxmToken(token: string): { gameSlug: string; modId: number; fileId: number; key: string; expires: number } | null;
    pendingNxm(): NxmRequest[];
    dismissNxm(token: string): void;
    /** Called by the app shell with a raw nxm:// URL (from argv, second-instance or open-url). Invalid links are ignored. */
    receiveNxmUrl(url: string): void;
}

export interface DownloadProgress {
    receivedBytes: number;
    /** null when the server sent no content-length. */
    totalBytes: number | null;
}

export interface DownloadService {
    /**
     * Streams an https URL to `destPath` via `<destPath>.part`, renaming on success.
     * Follows redirects (https only), verifies the byte count against content-length,
     * removes the partial file on failure/cancel. Throws AppError NETWORK / CANCELLED / IO.
     */
    toFile(
        url: string,
        destPath: string,
        options?: { signal?: AbortSignal; onProgress?: (progress: DownloadProgress) => void; maxBytes?: number },
    ): Promise<{ sizeBytes: number }>;
    /** Small JSON/text fetch with timeout and size cap. */
    text(url: string, options?: { signal?: AbortSignal; headers?: Record<string, string>; maxBytes?: number; timeoutMs?: number }): Promise<string>;
}

// ──────────────────────────── archives ───────────────────────────

/**
 * Safe archive access (.zip, .7z, .rar). Implementations guarantee that nothing is ever written
 * outside `destDir`: entries with absolute paths, drive letters, `..` segments or links are
 * rejected with AppError('ARCHIVE_UNSAFE'), unreadable archives with AppError('ARCHIVE_INVALID').
 */
export interface ArchiveService {
    isSupported(filePath: string): boolean;
    list(archivePath: string, options?: { signal?: AbortSignal }): Promise<ArchiveEntry[]>;
    /** Extracts the whole archive into `destDir` (created if missing) in one pass. On failure `destDir` is removed if it was empty or missing beforehand. */
    extract(
        archivePath: string,
        destDir: string,
        options?: { signal?: AbortSignal; onProgress?: (fraction: number) => void },
    ): Promise<void>;
}

// ───────────────────────────── mods ─────────────────────────────

export interface ModsService {
    list(gameId: string): Promise<InstalledMod[]>;
    counts(gameId: string): Promise<{ installed: number; enabled: number }>;
    /** Disables every enabled mod and returns their keys so they can be restored with `enable`. */
    disableAll(gameId: string): Promise<string[]>;
    enable(gameId: string, modKeys: string[]): Promise<void>;
    /** Builds a plan for a list of nexus mods (used by list import and server mod lists). */
    planFromEntries(args: {
        gameId: string;
        title: string;
        entries: { modId: number; fileId: number; name?: string; version?: string }[];
    }): Promise<ModListPlan>;
    cacheList(): Promise<CachedArchive[]>;
}

export interface ServersService {
    /** Required (and optionally optional) mods of a listed server, for `mods.planList`. */
    modEntries(serverId: string, includeOptional: boolean): Promise<{ title: string; gameKey: string; entries: { modId: number; fileId: number }[] }>;
}

// ───────────────────────────── container ─────────────────────────────

export interface Core {
    paths: AppPaths;
    logger: Logger;
    events: EventBus;
    jobs: JobsService;
    settings: SettingsService;
    secrets: SecretsService;
    games: GamesService;
    modloader: ModloaderService;
    nexus: NexusService;
    downloads: DownloadService;
    archives: ArchiveService;
    mods: ModsService;
    servers: ServersService;
}
