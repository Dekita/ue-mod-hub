/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/shared/types/nexus-collections.ts
*
* Collections published on Nexus Mods: one in a browse list, one revision with its mods, and the
* downloads a collection preview waits for when the account has to fetch them from the mod pages.
* Plain serialisable data only: it crosses IPC.
*
*/

/** What a list of Nexus collections is ordered by, always most first. */
export type NexusCollectionSort = 'endorsements' | 'downloads' | 'updated';

/** A collection on Nexus Mods, as lists and the details show it. Its texts are UNTRUSTED. */
export interface NexusCollection {
    /** The collection's id in links (`nexusmods.com/games/<game>/collections/<slug>`). */
    slug: string;
    gameSlug: string;
    name: string;
    summary: string;
    author: string;
    category: string | null;
    endorsements: number;
    downloads: number;
    /** The tile picture and its smaller copy. Both https on a Nexus Mods host, or null. */
    tileUrl: string | null;
    thumbnailUrl: string | null;
    /** The newest published revision (null when it has none). */
    revision: number | null;
    modCount: number;
    /** Download size of every mod together. */
    sizeBytes: number;
    /** ISO timestamp of the newest revision. */
    updatedAt: string | null;
    adult: boolean;
    /** Page on nexusmods.com. */
    url: string;
}

/** One page of a collection browse list. */
export interface NexusCollectionsPage {
    collections: NexusCollection[];
    /** Collections matching the whole search, not just this page. */
    total: number;
    /** Where the next page starts; null on the last page. */
    nextOffset: number | null;
}

/** A mod file a revision lists. */
export interface NexusCollectionMod {
    modId: number;
    fileId: number;
    /** The mod's name; the file's when the mod has none. UNTRUSTED. */
    name: string;
    version: string;
    sizeBytes: number;
    /** The curator marked it optional. */
    optional: boolean;
    adult: boolean;
}

/** One revision of a collection: what it is, the mods it lists in order, and what it lists that the app cannot bring in. */
export interface NexusCollectionRevision {
    /** `revision`, `modCount`, `sizeBytes` and `adult` are this revision's. */
    collection: NexusCollection;
    revision: number;
    /** The newest published revision, when Nexus says. */
    latestRevision: number | null;
    mods: NexusCollectionMod[];
    /** Things hosted outside Nexus Mods (never downloaded by the app). UNTRUSTED text; `url` is https or null. */
    external: { name: string; url: string | null; optional: boolean }[];
    /** Listed mods whose file is no longer on Nexus Mods. */
    deletedFiles: number;
    /** Names of listed mods that belong to another game's page. UNTRUSTED. */
    otherGames: string[];
}

/** Where a collection came from, when that is Nexus Mods. */
export interface CollectionNexusOrigin {
    gameSlug: string;
    slug: string;
    revision: number;
}

/** What a preview says about a Nexus collection next to its mods: where it is from and what is not carried over. */
export interface CollectionPlanNexus extends CollectionNexusOrigin {
    url: string;
    adult: boolean;
    /** A newer revision than this one is published. */
    latestRevision: number | null;
    external: { name: string; url: string | null; optional: boolean }[];
    deletedFiles: number;
    otherGames: string[];
}

/**
 * The files of a previewed collection that the account downloads from the mod pages ("Mod Manager
 * Download"), while the app watches for their links: waiting for the click, being downloaded, or in
 * the download cache.
 */
export interface PlanDownloads {
    planId: string;
    files: { modId: number; fileId: number; state: 'waiting' | 'downloading' | 'ready' }[];
}
