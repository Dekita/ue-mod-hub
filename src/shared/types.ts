/**
 * Domain types shared by main, preload and renderer.
 * Everything here must be plain serialisable data (it crosses IPC).
 */
import type { TextSize } from './fonts';

// ───────────────────────────── app ─────────────────────────────

export interface AppInfo {
    name: string;
    version: string;
    /** process.platform, e.g. "win32". */
    platform: string;
    isPackaged: boolean;
    /** OS locale, e.g. "en-GB". */
    systemLocale: string;
}

export type WindowAction = 'minimize' | 'toggleMaximize' | 'close';

/** Places the renderer may ask main to reveal in the file manager. Never a raw path. */
export type RevealTarget =
    | { kind: 'appLog' }
    | { kind: 'cache' }
    | { kind: 'game'; gameId: string }
    | { kind: 'pakMods'; gameId: string }
    | { kind: 'ue4ss'; gameId: string }
    | { kind: 'dna'; gameId: string }
    /** The folder where users add or override game configs. */
    | { kind: 'gameConfigs' };

// ─────────────────────────── settings ──────────────────────────

export interface Settings {
    locale: string;
    appearance: {
        /** Theme id, see renderer theme registry. */
        theme: string;
        /** Background image id, or null for none. */
        background: string | null;
        /** 0..1 */
        backgroundOpacity: number;
        /** Font for all text: a bundled font id (shared/fonts.ts), default 'lexend'. */
        textFont: string;
        /** Font for brand moments (app name in the title bar and on About): a bundled font id or 'same' (the default). */
        headingFont: string;
        /** Root text size. */
        textSize: TextSize;
    };
    startup: {
        launchAtLogin: boolean;
        startMinimized: boolean;
        minimizeToTray: boolean;
    };
    integrations: {
        /** Register as the handler for nxm:// links ("Mod manager download" on Nexus). */
        nxmLinks: boolean;
        discordRpc: boolean;
    };
    updates: { auto: boolean };
    /** Open devtools with the main window. */
    devtools: boolean;
    /** The first-run setup was completed or skipped. */
    onboarded: boolean;
    /** Absolute folder where downloaded archives are kept. Display only in the renderer. */
    cacheDir: string;
    activeGameId: string | null;
}

/** Deep partial of Settings accepted by `settings.update`. cacheDir is changed via `settings.pickCacheDir`. */
export type SettingsPatch = {
    locale?: string;
    appearance?: Partial<Settings['appearance']>;
    startup?: Partial<Settings['startup']>;
    integrations?: Partial<Settings['integrations']>;
    updates?: Partial<Settings['updates']>;
    devtools?: boolean;
    onboarded?: boolean;
};

// ──────────────────────────── games ────────────────────────────

export type Platform = 'steam' | 'epic' | 'xbox';
export type Variant = 'game' | 'demo' | 'server';

export interface PlatformTarget {
    /** Store app id (Steam app id), if known. */
    appId: string | null;
    /** Unreal project folder inside the install dir, e.g. "Pal". */
    projectRoot: string;
    /** Executable name without ".exe", relative to the install dir. */
    exe: string;
    /** Regex source the install path must match (used to tell demo from full game). */
    pathPattern?: string;
    /** Launch through the store client (steam://rungameid/…) instead of the exe. */
    launchViaStore?: boolean;
}

/** Mod loaders the app can install. */
export type ModloaderKind = 'ue4ss' | 'dna';

/**
 * Where a loader release is downloaded from. A spec lists one or more; they are tried in order,
 * so a config can prefer Nexus and fall back to GitHub (Nexus direct downloads need Premium).
 */
export type ModloaderSource =
    /** A GitHub release asset. `tag` defaults to the latest release; `asset` is a regex on the asset file name (default: the first .zip). */
    | { type: 'github'; repo: string; tag?: string; asset?: string }
    /** A file of a Nexus Mods page. `game` is the Nexus game domain (the modding-tools pages live under "site"). Without `fileId` the newest main file is used. */
    | { type: 'nexus'; game: string; modId: number; fileId?: number }
    /** A fixed https download link. */
    | { type: 'url'; url: string; version?: string };

export interface ModloaderSpec {
    kind: ModloaderKind;
    /** Mods for this game generally need the loader. */
    required: boolean;
    /** Tried in order until one works. */
    sources: ModloaderSource[];
    /** Archive has a single wrapping folder that must be stripped (UE4SS forks). */
    stripArchiveRoot?: boolean;
    /** Files to overwrite after install: path relative to the install dir → https URL. */
    patches: Record<string, string>;
    /** UE4SS only: UE4SS-settings.ini overrides applied after install, keyed "Section.Key". */
    settings: Record<string, string | number | boolean>;
}

export interface GameVariantDefinition {
    platforms: Partial<Record<Platform, PlatformTarget>>;
    /** Loaders this variant supports, in the order they should be offered. At most one entry per kind. */
    modloaders: ModloaderSpec[];
}

export interface GameDefinition {
    /** Stable key, e.g. "palworld". */
    key: string;
    name: string;
    /** Nexus Mods game domain, e.g. "palworld". Null when the game has no Nexus page. */
    nexusSlug: string | null;
    /** Nexus mod id of this app's own page for that game (Discord button), if any. */
    appNexusModId?: number;
    hidden?: boolean;
    /** True for user-defined games that are not in the built-in catalog. */
    custom?: boolean;
    variants: Partial<Record<Variant, GameVariantDefinition>>;
    /** Short blurb for the Play page. UNTRUSTED when `source` is 'user': render as plain text. */
    description: string | null;
    /** Where this definition was loaded from: shipped with the app, or the user's game-configs folder. */
    source: 'builtin' | 'user';
    art: GameArt;
    /** Id of the built-in theme "Match my game" uses for this game, when the game has no theme file of its own. */
    defaultThemeId: string | null;
    /**
     * Colours from the game's own theme file, when it ships one: `--dek-*` variable name → CSS colour
     * (same variables as the classic theme files). Validated to be plain colours by main.
     */
    themeVars: Record<string, string> | null;
}

/** Image URLs ready for `<img src>` (served by the app; never remote). */
export interface GameArt {
    /** Key art for the game card / Play panel. */
    card: string | null;
    /** Backdrop images, in order. */
    backgrounds: string[];
}

export type ModloaderState = 'unsupported' | 'notInstalled' | 'installed';

export interface ModloaderStatus {
    kind: ModloaderKind;
    state: Exclude<ModloaderState, 'unsupported'>;
    required: boolean;
    /** Version/tag recorded at install time, when installed by this app. */
    installedVersion: string | null;
    /** Which kind of source the installed copy came from, when installed by this app. */
    installedFrom: ModloaderSource['type'] | null;
    /** True when the loader files exist but were not installed by this app. */
    external: boolean;
    /** True when the first usable source is Nexus and the account cannot download directly (needs the site's "Mod manager download" button). */
    needsNexusLink: boolean;
    /** Page to send the user to for a manual / mod-manager download, when a Nexus source exists. */
    nexusUrl: string | null;
}

export interface ManagedGame {
    /** `${gameKey}.${platform}.${variant}` — same format the previous app used. */
    id: string;
    gameKey: string;
    platform: Platform;
    variant: Variant;
    name: string;
    nexusSlug: string | null;
    /** Nexus mod id of this app's own page for the game, when it has one. */
    appNexusModId?: number | null;
    custom: boolean;
    /** Install directory (display only). */
    path: string;
    /** False when the folder no longer validates (moved/uninstalled). */
    valid: boolean;
    /** One entry per loader the game supports (empty when it supports none). */
    modloaders: ModloaderStatus[];
    installedModCount: number;
    enabledModCount: number;
}

export interface DetectedGame {
    gameKey: string;
    name: string;
    platform: Platform;
    variant: Variant;
    path: string;
    alreadyManaged: boolean;
}

// ──────────────────────────── nexus ────────────────────────────

export interface NexusAccount {
    userId: number;
    name: string;
    isPremium: boolean;
    isSupporter: boolean;
    avatarUrl: string | null;
}

export interface NexusRateLimits {
    dailyRemaining: number | null;
    dailyLimit: number | null;
    hourlyRemaining: number | null;
    hourlyLimit: number | null;
}

export interface NexusState {
    hasKey: boolean;
    account: NexusAccount | null;
    rateLimits: NexusRateLimits | null;
}

export type NexusFeed = 'trending' | 'latestAdded' | 'latestUpdated' | 'tracked';

export interface NexusMod {
    modId: number;
    gameSlug: string;
    name: string;
    summary: string;
    /** Raw BBCode/HTML as returned by Nexus. UNTRUSTED — render only through the safe renderer. */
    description: string | null;
    pictureUrl: string | null;
    version: string;
    author: string;
    uploaderName: string;
    uploaderProfileUrl: string | null;
    downloads: number;
    uniqueDownloads: number;
    endorsements: number;
    /** ISO timestamps */
    createdAt: string | null;
    updatedAt: string | null;
    available: boolean;
    adult: boolean;
    /** Page on nexusmods.com */
    url: string;
}

export interface NexusFile {
    fileId: number;
    name: string;
    fileName: string;
    version: string;
    category: 'main' | 'update' | 'optional' | 'old' | 'miscellaneous' | 'archived' | 'other';
    isPrimary: boolean;
    sizeBytes: number;
    uploadedAt: string | null;
    /** UNTRUSTED text. */
    description: string;
    /** UNTRUSTED html. */
    changelogHtml: string | null;
}

/** An nxm:// link received by the app. The download key never reaches the renderer. */
export interface NxmRequest {
    /** Opaque handle to pass back to `mods.installNexus`. */
    token: string;
    gameSlug: string;
    modId: number;
    fileId: number;
    /** Managed game matching the slug, if any. For a mod-loader link: the active game when it supports that loader, else the first managed game that does. */
    gameId: string | null;
    /** Set when the link is for a mod loader release (its Nexus page is listed in a game config) rather than a mod. */
    modloaderKind: ModloaderKind | null;
    receivedAt: string;
}

// ───────────────────────────── mods ────────────────────────────

/**
 * Where an archive's content is placed, relative to the game.
 * `auto` lets the install rules decide from the archive layout.
 */
export type InstallTarget =
    | 'auto'
    | 'gameRoot'
    | 'projectRoot'
    | 'binaries'
    | 'content'
    | 'paks'
    | 'pakMods'
    | 'logicMods'
    | 'ue4ssMods'
    | 'dnaMods'
    | 'dnaPatches'
    | 'movies'
    | 'splash';

export type ModSource = 'nexus' | 'local';

export interface InstalledMod {
    /** Stable key inside one game: `nexus:<modId>` or `local:<slug>`. */
    key: string;
    source: ModSource;
    name: string;
    version: string;
    enabled: boolean;
    /** Resolved target (never 'auto'). */
    target: Exclude<InstallTarget, 'auto'>;
    nexus: { modId: number; fileId: number } | null;
    /** Archive file name in the cache. */
    archiveName: string;
    /** Whether the archive is still in the cache (needed to re-enable/repair). */
    archiveAvailable: boolean;
    installedAt: string;
    fileCount: number;
    /** Installed files relative to the game install dir, forward slashes. */
    files: string[];
    pictureUrl: string | null;
    summary: string | null;
}

export interface ArchiveEntry {
    /** Path inside the archive, forward slashes. Directories end with "/". */
    path: string;
    isDirectory: boolean;
    sizeBytes: number;
}

export interface LocalArchivePreview {
    archivePath: string;
    suggestedName: string;
    entries: ArchiveEntry[];
    /** What `auto` resolves to for this archive. */
    suggestedTarget: Exclude<InstallTarget, 'auto'>;
    /** Entries that would be skipped (unsupported/unsafe), with the reason. */
    skipped: { path: string; reason: string }[];
}

export interface VerifyReport {
    modKey: string;
    name: string;
    ok: boolean;
    missing: string[];
    modified: string[];
}

export interface ModUpdate {
    modKey: string;
    name: string;
    modId: number;
    installedVersion: string;
    installedFileId: number;
    latestVersion: string;
    latestFileId: number;
    latestFileName: string;
}

/** Portable mod list (export/import, server mod lists). */
export interface ModListFile {
    format: 'ue-mod-hub.modlist';
    version: 1;
    gameKey: string;
    mods: { modId: number; fileId: number; name?: string; version?: string }[];
}

export interface ModListPlanItem {
    modId: number;
    fileId: number;
    name: string;
    version: string | null;
    action: 'install' | 'update' | 'keep' | 'remove';
    /** Why this item cannot be applied, if it can't (e.g. needs Nexus Premium, file deleted). */
    blocked: string | null;
}

export interface ModListPlan {
    planId: string;
    gameId: string;
    title: string;
    items: ModListPlanItem[];
    /** False when any install/update item is blocked; apply is refused in that case unless `skipBlocked`. */
    canApply: boolean;
}

export interface CachedArchive {
    /** Opaque id for delete. */
    id: string;
    fileName: string;
    sizeBytes: number;
    gameKey: string | null;
    modId: number | null;
    fileId: number | null;
    /** Mod keys (any game) currently installed from this archive. */
    inUseBy: string[];
    modifiedAt: string;
}

// ───────────────────────────── jobs ────────────────────────────

export type JobKind = 'download' | 'install' | 'modloader' | 'modlist' | 'repair';
export type JobState = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';

export interface JobLogLine {
    at: string;
    level: 'info' | 'warn' | 'error';
    text: string;
}

export interface Job {
    id: string;
    kind: JobKind;
    /** For mod-loader jobs: which loader. */
    modloaderKind?: ModloaderKind | null;
    title: string;
    gameId: string | null;
    state: JobState;
    /** 0..1, or null when indeterminate. */
    progress: number | null;
    /** Short current step, e.g. "Downloading 12.3 / 40 MB". */
    detail: string | null;
    cancellable: boolean;
    error: { code: string; message: string } | null;
    /** Most recent lines, capped. */
    log: JobLogLine[];
    createdAt: string;
    finishedAt: string | null;
}

export interface JobRef {
    jobId: string;
}

// ──────────────────────────── servers ──────────────────────────

export interface ServerEntry {
    /** Opaque id (hash of the server address). */
    id: string;
    gameKey: string;
    name: string;
    /** UNTRUSTED plain text. */
    description: string;
    /** UNTRUSTED markdown. */
    longDescription: string | null;
    splashUrl: string | null;
    logoUrl: string | null;
    gameVersion: string | null;
    platform: string | null;
    players: number | null;
    maxPlayers: number | null;
    hasPassword: boolean;
    discordInvite: string | null;
    /** Number of required / optional mods. */
    requiredModCount: number;
    optionalModCount: number;
    hasSavedPassword: boolean;
}

// ───────────────────────────── logs ────────────────────────────

export type LogSource = 'app' | 'ue4ss';

export interface LogSnapshot {
    source: LogSource;
    exists: boolean;
    /** Display path. */
    path: string | null;
    /** Tail of the file. */
    text: string;
    truncated: boolean;
}

// ──────────────────────────── updater ──────────────────────────

export type UpdaterPhase = 'idle' | 'disabled' | 'checking' | 'available' | 'downloading' | 'ready' | 'upToDate' | 'error';

export interface UpdaterState {
    phase: UpdaterPhase;
    currentVersion: string;
    availableVersion: string | null;
    /** 0..1 while downloading. */
    progress: number | null;
    error: string | null;
}

// ──────────────────────── modloader settings ───────────────────

/** Parsed UE4SS-settings.ini: section → key → raw value. */
export type Ue4ssSettings = Record<string, Record<string, string>>;
