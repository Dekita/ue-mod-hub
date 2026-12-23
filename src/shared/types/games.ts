/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/shared/types/games.ts
* 
* Managed games, their definitions, mod loaders and loader settings.
* Plain serialisable data only: it crosses IPC.
* 
*/
import type { InstallTarget } from './mods';
import type { ThemeColourVar } from '../theme-colours';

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
    /** A fixed https download link. With `sha256` (lower-case hex) the download must have that SHA-256, or the install fails. */
    | { type: 'url'; url: string; version?: string; sha256?: string };

/**
 * A further download a loader needs to work for a game, installed after the loader itself: e.g. DNA's
 * per-game profile, from the game's own Nexus Mods page.
 */
export interface LoaderPart {
    /** Stable id, e.g. "profile". */
    id: string;
    /** Shown in the app, e.g. "Stellar Blade profile". */
    name: string;
    /** Tried in order until one works. */
    sources: ModloaderSource[];
    /**
     * A file that shows the part is there, relative to the game's project folder; the last segment may
     * use "*" (e.g. "DNA/Profiles/StellarBlade.*.json"). Without it, only an install by the app counts.
     */
    detect?: string;
}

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
    /** SHA-256 (lower-case hex) a patch download must have, by the same paths as `patches`; only for patches that give one. */
    patchHashes?: Record<string, string>;
    /** UE4SS only: UE4SS-settings.ini overrides applied after install, keyed "Section.Key". */
    settings: Record<string, string | number | boolean>;
    /** Further downloads the loader needs for this game, installed after it in this order. */
    parts?: LoaderPart[];
}

export interface GameVariantDefinition {
    platforms: Partial<Record<Platform, PlatformTarget>>;
    /** Loaders this variant supports, in the order they should be offered. At most one entry per kind. */
    modloaders: ModloaderSpec[];
    /**
     * Loaders switched off with `enabled: false`: never offered, but reported as installed (outside the
     * app) when their files are found, e.g. installed by hand. Absent when there are none.
     */
    hiddenModloaders?: ModloaderSpec[];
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
    /**
     * Colours from the game's theme.css (its theme in the picker and for "Match my game"; games without one
     * use the app theme): `--dek-*` variable name → CSS colour
     * (same variables as the classic theme files). Validated to be plain colours by main.
     */
    themeVars: Record<string, string> | null;
    /** The game's own install rules from its game.json, added to the built-in Unreal rules. */
    install?: GameInstallRules;
    /** The user made this config in the app (only those can be exported). */
    ownConfig?: boolean;
}

// ───────────────────────────── game configs (editor, import, export) ─────────────────────────────

/** What the config editor edits: the basics of one variant/platform of a game.json, plus its theme colours. */
export interface GameConfigDraft {
    name: string;
    description: string;
    /** Nexus Mods game domain, '' for none. */
    nexusSlug: string;
    /** The variant and platform being edited (other ones in game.json are left as they are). */
    variant: Variant;
    platform: Platform;
    projectRoot: string;
    /** Exe relative to the install folder, without ".exe". */
    exe: string;
    /** Steam app id, '' for none. */
    steamAppId: string;
    /** Start the game through Steam (needs the app id). */
    launchViaSteam: boolean;
    loaders: { ue4ss: boolean; dna: boolean };
    /** Theme colours (#rrggbb); null for no theme.css (the app's own colours). */
    colours: Record<ThemeColourVar, string> | null;
}

/** A config as the editor opens it. */
export interface GameConfigEditable {
    key: string;
    draft: GameConfigDraft;
    art: GameArt;
    ownConfig: boolean;
    /** Ids of managed games that use this config. */
    usedBy: string[];
}

/** A new config's starting point, from the game folder the user picked. */
export interface GameConfigFolder {
    path: string;
    draft: GameConfigDraft;
}

/**
 * What installing a mod loader with a config would download and overwrite, for the confirmation before
 * the config is installed: a config is not only a description of the game.
 */
export interface GameConfigDownloads {
    /** Where each loader (and its parts) is downloaded from, e.g. "github.com/UE4SS-RE/RE-UE4SS"; a direct link is shown whole (never its host alone). */
    sources: { loader: ModloaderKind; from: string; /** A fixed link to any site, not GitHub or Nexus Mods. */ direct: boolean; /** The config names the SHA-256 the download must have. */ checked: boolean }[];
    /**
     * Files in the game folder replaced after a loader install: path relative to the game folder, and where
     * the file comes from: "raw.githubusercontent.com/owner/repo" for a file on GitHub, otherwise the whole link.
     */
    patches: { path: string; from: string; checked: boolean }[];
    /** Loader settings the config overrides after an install (UE4SS-settings.ini): "Section.Key" and the value written, as text. */
    settings: { loader: ModloaderKind; key: string; value: string }[];
    /**
     * The program each edition starts when the game is launched, relative to the game folder (with ".exe"):
     * through the store when `storeAppId` is set, and only in a folder matching `pathPattern` when it has one.
     */
    launches?: { exe: string; storeAppId: string | null; pathPattern: string | null }[];
    /** The game folders the config's own install rules send mod files to (install target names, e.g. "binaries"), sorted. */
    installTargets?: string[];
}

/** What a config archive (.zip / .7z / .rar) holds, before it is installed. */
/** A game config anyone can get (from the project's index): on Nexus Mods, or else from GitHub. */
export interface AvailableGameConfig {
    key: string;
    name: string;
    /** A config of this key is in the user's games folder. */
    installed: boolean;
    /** Its page on Nexus Mods, where it is got from when it is there. */
    nexusUrl: string | null;
    /** Not on Nexus Mods, but downloadable from GitHub. */
    github: boolean;
    /** https picture on Nexus Mods' image hosts, for a config that is not installed. */
    picture: string | null;
}

/**
 * What getting an available config did: opened its Nexus Mods page (no Premium: the user downloads it
 * there with "Mod manager download"), or downloaded it and is holding it for the user's answer.
 */
export type AvailableConfigResult = { kind: 'opened'; url: string } | { kind: 'archive'; info: GameConfigArchiveInfo };

export interface GameConfigArchiveInfo {
    path: string;
    key: string;
    name: string;
    /** A config with this key is already installed (importing replaces it). */
    exists: boolean;
    /**
     * The name of that installed config, which need not be the name this archive gives the game: an
     * archive replaces the config of its folder's key. Null when nothing is replaced.
     */
    installedName?: string | null;
    /** What the config makes the app download, overwrite and set when one of its mod loaders is installed. */
    downloads: GameConfigDownloads;
    /** The config's card picture as a data: URL, for the confirmation before installing (none when it has no card or a very large one). */
    picture?: string | null;
}

/** What a dropped archive is: a game config, a mod loader release or one of its parts, or a mod. */
export type DroppedArchiveKind = { kind: 'config' } | { kind: 'loader'; loader: ModloaderKind; part: boolean } | { kind: 'mod' };

/** Facts code works out from an archive's files, for install rules to match on. */
export type InstallFact = 'logicModMarker';

/** Sends loose files (outside any known game folder) to a target. First match wins. */
export interface InstallFileRule {
    id: string;
    /** Glob on the file's path inside the mod (after wrapper folders), case-insensitive. */
    match?: string;
    /** Lower-case extensions without the dot. */
    ext?: readonly string[];
    /** Only when this fact is true for the archive. */
    fact?: InstallFact;
    /** Only when a pak sits in the same folder of the archive. */
    besidePak?: boolean;
    /** Only for files that are not empty. */
    nonEmpty?: boolean;
    to: Exclude<InstallTarget, 'auto'>;
    /** Plain sub-folder of the target, e.g. "MyFramework/mods". */
    sub?: string;
    /** Drop the archive's folders and keep only the file name. */
    flatten?: boolean;
    /** Loader kind or framework id the mod needs when this rule places a file. */
    needs?: string;
}

/** Turns the folder holding a marker into one mod folder that is installed as a whole. */
export interface InstallUnitRule {
    id: string;
    /** File names (case-insensitive) that mark the folder they are in. */
    marker?: readonly string[];
    /** Folder names (case-insensitive) that mark their parent folder. */
    markerFolder?: readonly string[];
    /** Only when some file of the folder has one of these extensions. */
    anyExt?: readonly string[];
    /** Only when every file of the folder (docs and pictures aside) has one of these extensions. */
    onlyExt?: readonly string[];
    to: Exclude<InstallTarget, 'auto'>;
    sub?: string;
    needs?: string;
}

/** Something mods depend on that is not one of the app's mod loaders, e.g. a framework mod. */
export interface InstallFramework {
    name: string;
    /** Nexus Mods page of the framework (this game's domain). */
    nexusModId?: number;
    /**
     * Any of these existing (relative to the target's folder) means it is installed. Name one of the
     * framework's own files: a folder may be created by the mods that install into it.
     */
    providedBy: readonly { in: Exclude<InstallTarget, 'auto'>; path: string }[];
}

/** A game's own install rules (game.json `install`). Rule ids are already prefixed with "game:". */
export interface GameInstallRules {
    junk?: readonly string[];
    roots?: Readonly<Record<string, Exclude<InstallTarget, 'auto'>>>;
    units?: readonly InstallUnitRule[];
    files?: readonly InstallFileRule[];
    targetNeeds?: Readonly<Partial<Record<Exclude<InstallTarget, 'auto'>, string | null>>>;
    frameworks?: Readonly<Record<string, InstallFramework>>;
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
    /** Which kind of source the installed copy came from ('file': an archive the user dropped), when installed by this app. */
    installedFrom: ModloaderSource['type'] | 'file' | null;
    /** Every part the game's config lists for this loader (e.g. DNA's per-game profile). Absent when none. */
    parts?: { id: string; name: string }[];
    /** True when the loader files exist but were not installed by this app. */
    external: boolean;
    /** True when the first usable source is Nexus and the account cannot download directly (needs the site's "Mod manager download" button). */
    needsNexusLink: boolean;
    /** Page to send the user to for a manual / mod-manager download, when a Nexus source exists. */
    nexusUrl: string | null;
    /**
     * True for a loader the game's config does not list at all, found installed (by hand): shown so its
     * log and folder work, but the app has no source to install or reinstall it from.
     */
    unlisted?: boolean;
    /** Parts the loader needs that are not there (only while the loader is installed). Absent when none. */
    missingParts?: MissingLoaderPart[];
}

/** A mod loader (or one of its parts) installed by the app, against what a reinstall would install now. */
export interface LoaderUpdateInfo {
    kind: ModloaderKind;
    /** The part's id; null for the loader itself. */
    part: string | null;
    name: string;
    installedVersion: string | null;
    latestVersion: string | null;
    /** update: a different (newer, or newly pinned) release · current · pinned: fixed by the config and installed · unknown: could not be looked up. */
    state: 'update' | 'current' | 'pinned' | 'unknown';
    /** The update comes through Nexus' "Mod manager download" (the account can't download it directly). */
    needsNexusLink: boolean;
    nexusUrl: string | null;
    /** Why it could not be looked up (state 'unknown'). */
    error: string | null;
}

export interface MissingLoaderPart {
    id: string;
    name: string;
    /** The account can't download it directly: the user fetches it with Nexus' "Mod manager download". */
    needsNexusLink: boolean;
    /** Its Nexus Mods page, when it has a Nexus source. */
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
    /** Steam build id of the installed game, when known. Compared with InstalledMod.gameBuild to spot game updates. */
    buildId?: string | null;
}

export interface DetectedGame {
    gameKey: string;
    name: string;
    platform: Platform;
    variant: Variant;
    path: string;
    alreadyManaged: boolean;
}

/** Parsed UE4SS-settings.ini: section → key → raw value. */
export type Ue4ssSettings = Record<string, Record<string, string>>;
