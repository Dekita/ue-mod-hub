/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/core.ts
* 
* Declares the main-process service interfaces and the Core container that wires modules together.
* 
* Service interfaces of the main process.
* 
* Every module implements its interface and receives the whole `Core` so it can call the others.
* Modules must not call other services while being constructed (the container is filled in order);
* use them only from methods.
* 
*/
import type { AppEvents, EventName } from '@shared/contract';
import type { WindowState } from './settings/schema';
import type { DraftRequest, DraftResult, UploadStep } from './nexus/publish';
import type {
    GameConfigArchiveInfo,
    ArchiveEntry,
    CachedArchive,
    GameDefinition,
    InstalledMod,
    Job,
    JobKind,
    JobLogLine,
    JobQuestion,
    JobRef,
    JobSubject,
    ManagedGame,
    CollectionPlan,
    ModloaderKind,
    ModloaderSpec,
    ModloaderStatus,
    NexusCollectionRevision,
    NexusFile,
    NexusRequirement,
    NexusMod,
    NexusState,
    NxmRequest,
    Platform,
    PlatformTarget,
    Settings,
    SettingsPatch,
    Variant,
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
    /** Scratch space for staging extractions. What an earlier run left in it is removed at startup (base/paths.ts). */
    tempDir: string;
    /** Bundled read-only resources (game configs, icons): process.resourcesPath when packaged, <repo>/resources in dev. */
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
    /** Logs a warning the user is also shown once the job finishes. */
    notice(text: string): void;
    /**
     * Waits for the user to pick one of the question's choices (a dialog); rejects CANCELLED when the job is
     * cancelled meanwhile. A question asked while another is open is shown after that one is answered.
     */
    ask(question: Omit<JobQuestion, 'id'>): Promise<string>;
    /** Throws AppError('CANCELLED') if the job was cancelled. */
    throwIfCancelled(): void;
}

export interface JobSpec {
    kind: JobKind;
    /** What the job works on (shared/types/jobs.ts); the renderer matches jobs to cards and rows by it. */
    subject?: JobSubject | null;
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
    /** The user's choice for a job's open question; ignored unless it is that question and one of its choices. */
    answer(jobId: string, questionId: string, choice: string): void;
    /**
     * For quitting: aborts every running job that can be cancelled and waits up to `graceMs` for the
     * running jobs to unwind (roll back, clear their journal). Resolves with how many are still running.
     * From the call on, a job that is started ends at once as cancelled, without running.
     */
    shutdown(graceMs: number): Promise<number>;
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

/** The app's own saved state next to the settings (never sent to the renderer), for the app shell. */
export interface AppStateService {
    /** Anonymous install id, sent with the user-count ping. */
    readonly uuid: string;
    readonly windowState: WindowState | null;
    setWindowState(state: WindowState): void;
    /** Writes the current state now; called on quit and from the crash handler. */
    flush(): void;
}

/** Secrets are encrypted at rest with Electron safeStorage and never sent to the renderer. */
export interface SecretsService {
    getNexusKey(): string | null;
    /** Throws IO when the change could not be saved; the key is then the one from before. */
    setNexusKey(key: string | null): void;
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
    /** Loaders the config switched off: not offered, but reported when found installed by hand. */
    hiddenModloaderSpecs?: ModloaderSpec[];
    paths: GamePaths;
    /** Steam build id of the installed game (null when unknown, e.g. not a Steam install). */
    buildId: string | null;
}

/**
 * What is known about a managed game without looking at its folder: from the saved record and its
 * catalog definition. For lookups (by id, by Nexus domain, by loader) where list()'s per-game
 * validation, loader status and mod counts would be wasted work.
 */
export interface GameSummary {
    id: string;
    gameKey: string;
    platform: Platform;
    variant: Variant;
    name: string;
    nexusSlug: string | null;
    appNexusModId: number | null;
    custom: boolean;
    path: string;
    /** Loaders the game's variant supports (installed or not). */
    loaders: ModloaderKind[];
}

/** Game config archives: what one is (before anything is installed), and installing it. */
export interface GameConfigArchives {
    inspectArchive(path: string): Promise<GameConfigArchiveInfo>;
    /** An installed config of the same game is only replaced with `replace`; without it that is INVALID_ARGS. */
    importArchive(path: string, replace: boolean): Promise<GameConfigArchiveInfo>;
}

export interface GamesService {
    list(): Promise<ManagedGame[]>;
    /** Cheap: no folder access. */
    summaries(): Promise<GameSummary[]>;
    /** The current game catalog (built-in plus the user's configs; custom games are not in it). */
    catalog(): GameDefinition[];
    /** Throws GAME_NOT_FOUND for unknown ids and GAME_INVALID when the folder no longer validates. */
    resolve(gameId: string): Promise<ResolvedGame>;
    /** Managed game for a Nexus game domain (prefers the active game). Cheap: no folder access. */
    findByNexusSlug(slug: string): Promise<GameSummary | null>;
    /** Starts the game (store link or exe). `vanilla` runs it with every mod disabled and restores them afterwards. */
    launch(gameId: string, options?: { vanilla?: boolean }): Promise<void>;
    /** Re-reads state and emits `games.changed` (call after mod/modloader changes that affect counts/status). */
    refresh(): Promise<void>;
    /** For a config that arrives as a download (a Nexus link). */
    configs: GameConfigArchives;
}

export interface ModloaderService {
    /** One status per loader the game supports. Never throws for a broken game folder. */
    status(game: ResolvedGame): Promise<ModloaderStatus[]>;
    /**
     * Installs a loader the game supports as a step of another job (a collection being applied): that
     * job shows the progress and cancels it, and a failure leaves the game as it was. Takes the game's
     * lock itself, so the caller must not hold it. BUSY while another loader install runs for the game.
     */
    installWithin(gameId: string, kind: ModloaderKind, job: JobContext): Promise<void>;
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
    /**
     * The secret part of an NxmRequest; null when unknown or expired. Looking does not use the link
     * up: it stays until `nxmUsed`, `dismissNxm` or its expiry, so a failed download can be tried again.
     */
    nxmGrant(token: string): { gameSlug: string; modId: number; fileId: number; key: string; expires: number } | null;
    /** A download with the link's key begins: the request leaves `pendingNxm` until `nxmFailed` puts it back. */
    nxmStarted(token: string): void;
    /** The link's download succeeded: the request is removed. */
    nxmUsed(token: string): void;
    /**
     * The link's download failed with `error`: the request is listed again and announced again
     * (`nxm.received`) so the user can retry. Not when the user cancelled, or Nexus refused the key.
     */
    nxmFailed(token: string, error: unknown): void;
    /** The links waiting for the user's decision (not those being downloaded). */
    pendingNxm(): NxmRequest[];
    /** The user does not want the link. */
    dismissNxm(token: string): void;
    /** The "Requirements" each mod lists on Nexus Mods (key "<game>:<modId>"), from the public API (no key needed). */
    requirements(mods: readonly { game: string; modId: number }[], options?: { refresh?: boolean }): Promise<Map<string, NexusRequirement[]>>;
    /** Called by the app shell with a raw nxm:// URL (from argv, second-instance or open-url). Invalid links are ignored. */
    receiveNxmUrl(url: string): void;
    /**
     * Lets the mods service take a mod file's link before the user is asked about it (a collection
     * being previewed waits for that file). `claim` returns true when it took the link: then nothing
     * announces it, and the taker sees to `nxmStarted` / `nxmUsed` / `dismissNxm`.
     */
    claimNxmWith(claim: (request: NxmRequest) => boolean): void;
    /**
     * One revision of a collection published on Nexus Mods (`revision` null: the newest published),
     * from the public API (no key needed). Throws NOT_FOUND when Nexus has none to show.
     */
    collectionRevision(gameSlug: string, slug: string, revision: number | null): Promise<NexusCollectionRevision>;
    /**
     * Uploads a collection archive for the signed-in account and waits until Nexus Mods has it ready.
     * Returns the upload's id. Nothing public exists yet; `signal` stops the transfer and the waiting.
     */
    uploadCollectionBundle(archivePath: string, fileName: string, options?: { signal?: AbortSignal; onStep?: (step: UploadStep) => void }): Promise<string>;
    /**
     * Creates a draft on Nexus Mods from an upload: a new collection, or a new revision of one. Sent
     * once and never tried again (a second request could create a second collection).
     */
    createCollectionDraft(request: DraftRequest): Promise<DraftResult>;
}

export interface DownloadProgress {
    receivedBytes: number;
    /** null when the server sent no content-length. */
    totalBytes: number | null;
}

export interface DownloadService {
    /**
     * Streams an https URL to `destPath` via a `.part` file of its own next to it, renaming on success.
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
    /**
     * Extracts the archive into `destDir` (created if missing) in one pass: everything, or with
     * `extensions` (lower-case, no dot) only the files of those types. On failure `destDir` is
     * removed if it was empty or missing beforehand.
     */
    extract(
        archivePath: string,
        destDir: string,
        options?: { signal?: AbortSignal; onProgress?: (fraction: number) => void; extensions?: readonly string[] },
    ): Promise<void>;
}

// ───────────────────────────── mods ─────────────────────────────

export interface ModsService {
    list(gameId: string): Promise<InstalledMod[]>;
    counts(gameId: string): Promise<{ installed: number; enabled: number }>;
    /** Disables every enabled mod and returns their keys so they can be restored with `enable`. */
    disableAll(gameId: string): Promise<string[]>;
    /**
     * Re-enables the given mods, attempting all of them. Resolves with the keys that could not be
     * enabled; rejects only when the game itself cannot be resolved.
     */
    enable(gameId: string, modKeys: string[]): Promise<{ failed: string[] }>;
    /** Builds a plan for a list of Nexus mods: a collection without a name, every mod switched on. */
    planFromEntries(args: {
        gameId: string;
        title: string;
        entries: { modId: number; fileId: number; name?: string; version?: string }[];
    }): Promise<CollectionPlan>;
    cacheList(): Promise<CachedArchive[]>;
    /** The download cache's mod loader files: <cache>/<game>/loaders/… (mod loader installs use it). */
    loaderArchives: LoaderArchives;
}

/** Which loader file a game wants: matched on all of these (the source only when both know it). */
export interface LoaderArchiveQuery {
    gameKey: string;
    loader: ModloaderKind;
    part: string | null;
    version: string;
    /** "nexus:<game>:<modId>:<fileId>", or the download link. */
    source: string;
}

/** A cached file: its ref in the cache, its original name and where it is on disk. */
export interface CachedFile {
    ref: string;
    fileName: string;
    absPath: string;
}

export interface LoaderArchives {
    /** The cached file for a loader release or part, when one matching every detail is there. */
    find(query: LoaderArchiveQuery): Promise<CachedFile | null>;
    /** Where to download it (its folder may not exist yet). */
    target(query: LoaderArchiveQuery, fileName: string): CachedFile;
    /** Records a finished download. */
    register(query: LoaderArchiveQuery, file: CachedFile): Promise<void>;
}

// ───────────────────────────── container ─────────────────────────────

export interface GameLocks {
    /**
     * Runs `task` while holding the game's lock, after the tasks queued before it. Everything that
     * writes into a game folder (mods and mod loaders) takes this one lock. Never nest it for one game.
     */
    run<T>(gameId: string, task: () => Promise<T>): Promise<T>;
}

/**
 * The game locks as the quit check sees them: whether anything is writing into a game folder
 * right now. Jobs are asked about by name; what holds a lock without being a job (turning a mod
 * off, uninstalling one) is short and is waited for.
 */
export interface GameLockWatch {
    /** The games with a task running or waiting for the lock. */
    held(): string[];
    /** Resolves once no lock is held or waited for. */
    idle(): Promise<void>;
}

export interface Core {
    paths: AppPaths;
    logger: Logger;
    events: EventBus;
    /** One lock per game folder, shared by every service that writes into it. */
    gameLocks: GameLocks;
    jobs: JobsService;
    settings: SettingsService;
    secrets: SecretsService;
    games: GamesService;
    modloader: ModloaderService;
    nexus: NexusService;
    downloads: DownloadService;
    archives: ArchiveService;
    mods: ModsService;
}
