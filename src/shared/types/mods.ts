/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/shared/types/mods.ts
* 
* Installed mods, install targets, archive previews, verify reports, updates and collections.
* Plain serialisable data only: it crosses IPC.
* 
*/
import type { ModloaderKind } from './games';
import type { CollectionNexusOrigin, CollectionPlanNexus } from './nexus-collections';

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
    /** Whether the archive is still in the cache (needed to repair, and to re-enable a mod that is not parked). */
    archiveAvailable: boolean;
    /** Disabled with its files kept by the app, so it can be turned on again without the archive. */
    parked?: boolean;
    installedAt: string;
    fileCount: number;
    /** Steam build id of the game when this mod's file was installed (null when unknown). */
    gameBuild: string | null;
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

/** Where one file of an archive would go, and which install rule decided it. */
export interface PlacedFile {
    /** Path inside the archive. */
    path: string;
    /** Destination relative to the game install dir, forward slashes. */
    dest: string;
    /** Rule id: "builtin:…" (built-in), "root:<folder>" (a known game folder in the archive), "explicit:<target>" (picked by the user) or the game config's own id. */
    rule: string;
}

/** A mod loader or framework an archive's files need. */
export interface ModRequirement {
    /** "ue4ss", "dna" or a framework id from the game config. */
    id: string;
    kind: 'loader' | 'framework';
    name: string;
    installed: boolean;
    /** Nexus Mods page of a framework (game domain + mod id), when the config names one. */
    nexus: { game: string; modId: number } | null;
}

export interface LocalArchivePreview {
    archivePath: string;
    suggestedName: string;
    entries: ArchiveEntry[];
    /** What `auto` resolves to for this archive. */
    suggestedTarget: Exclude<InstallTarget, 'auto'>;
    /** Entries that would be skipped (unsupported/unsafe), with the reason. */
    skipped: { path: string; reason: string }[];
    /** Where every installed file would go. */
    placed: PlacedFile[];
    /** Loaders and frameworks the files need, installed or not. */
    needs: ModRequirement[];
    /** Files it would put where the hub already manages one (another mod's, a mod loader's). */
    managed: { dest: string; owner: string; loader: ModloaderKind | null }[];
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

/** What a collection says about itself. Text someone else may have written: show it as plain text. */
export interface CollectionInfo {
    name: string;
    description: string;
    author: string;
    version: string;
}

/** A mod loader the collection was made with (`version` null when it was not known). */
export interface CollectionLoader {
    kind: ModloaderKind;
    version: string | null;
}

/**
 * A collection written to a file to share: the game, what it says about itself, the loaders it
 * expects and its Nexus mods in order, each switched on or off. Mods without a Nexus page stay out.
 */
export interface CollectionFile {
    format: 'ue-mod-hub.collection';
    version: 1;
    gameKey: string;
    info: CollectionInfo;
    loaders: CollectionLoader[];
    mods: { modId: number; fileId: number; name?: string; version?: string; enabled: boolean }[];
}

/** A collection saved in the app for one game, as the lists show it. */
export interface SavedCollection {
    info: CollectionInfo;
    loaders: CollectionLoader[];
    savedAt: string;
    /** Mods it lists, and how many of them it switches on. */
    modCount: number;
    enabledCount: number;
    /** Listed mods without a Nexus page: switched like the others, left out of a file. */
    localCount: number;
    /** Mods that go into a file when it is exported. */
    shareCount: number;
    /** The game's mods are switched exactly as it says right now. */
    active: boolean;
    /** The Nexus Mods collection and revision it was installed from, when it was. */
    nexus?: CollectionNexusOrigin | null;
    /** Where it is on Nexus Mods, once it was published from the app. */
    published?: CollectionPublished | null;
}

/** A published collection's place on Nexus Mods: the newest revision the app created, and its page. */
export interface CollectionPublished {
    revision: number;
    url: string;
}

/**
 * What publishing a saved collection to Nexus Mods would send, for the user to confirm first.
 * Nothing has been sent when this comes back.
 */
export interface CollectionPublishPreview {
    name: string;
    /** The Nexus Mods account it is published under. */
    account: string;
    /** Mods that go in, and how many of them are switched off (they go in as optional). */
    modCount: number;
    offCount: number;
    /** Mods left out: those without a Nexus page, and Nexus mods whose file is not known. */
    localCount: number;
    unknownCount: number;
    /** Names of the mods left out because Nexus Mods has removed or hidden their page. */
    gone: string[];
    /** A mod in it is marked adult on Nexus Mods, so the collection is too. */
    adult: boolean;
    /** Set when it was published before: publishing adds a revision to that collection. */
    published: CollectionPublished | null;
}

export interface CollectionPlanItem {
    /** The Nexus file this item is about; null for a mod without a Nexus page (or whose file is not known). */
    nexus: { modId: number; fileId: number } | null;
    /** The installed mod key this item keeps, updates, installs as, switches or removes. */
    modKey: string;
    name: string;
    version: string | null;
    /**
     * install / update / keep: a listed mod. unlisted: installed but not in the collection (switched
     * off; removed only when asked, and only when it came from Nexus). missing: a listed mod that is
     * not installed and that the app has no file to install from.
     */
    action: 'install' | 'update' | 'keep' | 'unlisted' | 'missing';
    /** Whether the mod is switched on once the collection is applied. */
    enabled: boolean;
    /** How applying changes the mod's switch: 'off' on an install means it is installed switched off. */
    switch: 'on' | 'off' | null;
    /** Why this item cannot be applied, if it can't (e.g. needs Nexus Premium, file deleted). */
    blocked: string | null;
    /**
     * Blocked only because the account cannot download it directly: the user gets it with "Mod
     * Manager Download" on the mod's page, and the preview takes it from there (see PlanDownloads).
     */
    manual?: boolean;
    /** The collection marks it optional: the preview lets the user leave it out. */
    optional?: boolean;
}

/** A loader the collection expects, against the game as it is. */
export interface CollectionPlanLoader {
    kind: ModloaderKind;
    /** The version the collection was made with. */
    version: string | null;
    installedVersion: string | null;
    /**
     * same: installed (nothing to do) · different: installed in another version, left as it is ·
     * install: missing, installed first when the plan is applied · needsLink: missing, and the
     * account can only get it with Nexus' "Mod manager download" · unsupported: the game's config
     * does not offer this loader.
     */
    state: 'same' | 'different' | 'install' | 'needsLink' | 'unsupported';
}

export interface CollectionPlan {
    planId: string;
    gameId: string;
    /** The collection's name, or where it came from when it has none. */
    title: string;
    /** Null for a bare list of mods (the older file formats). */
    info: CollectionInfo | null;
    loaders: CollectionPlanLoader[];
    items: CollectionPlanItem[];
    /** False when any install/update item is blocked; apply is refused in that case unless `skipBlocked`. */
    canApply: boolean;
    /** Set for a collection from Nexus Mods: where it is from, and what of it is not carried over. */
    nexus?: CollectionPlanNexus | null;
}

export interface CollectionSwitchResult {
    switchedOn: number;
    switchedOff: number;
    /** Names of mods that could not be switched (files in use, archive gone). */
    failed: string[];
    /** Listed mods that are no longer installed and can't be installed by the app. */
    missing: number;
    /** The first failure's message. */
    error: string | null;
}

/**
 * Switching to a saved collection: done at once when every mod it switches on is installed, else
 * the plan to look at first (nothing has changed).
 */
export type CollectionSwitchOutcome = { switched: CollectionSwitchResult } | { plan: CollectionPlan };

export interface CachedArchive {
    /** Opaque id for delete. */
    id: string;
    fileName: string;
    sizeBytes: number;
    gameKey: string | null;
    modId: number | null;
    fileId: number | null;
    /** A mod (or game config) archive, or a mod loader release or part. */
    kind: 'mod' | 'loader';
    loader: ModloaderKind | null;
    /** A loader file's version. */
    version: string | null;
    /** Mod keys (any game) currently installed from this archive; for a loader file, the loader it is installed as. */
    inUseBy: string[];
    modifiedAt: string;
}
