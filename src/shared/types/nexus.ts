/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/shared/types/nexus.ts
* 
* Nexus Mods account, mod, file and nxm link data.
* Plain serialisable data only: it crosses IPC.
* 
*/
import type { ModloaderKind } from './games';
import type { ArchiveEntry } from './mods';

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

/** What a browse list is ordered by (Nexus API v3 sort fields), always most first. */
export type NexusBrowseSort = 'endorsements' | 'downloads' | 'new' | 'updated';
/** How far back a browse list goes, in days: mods created (or, sorted by `updated`, updated) since then. */
export type NexusBrowsePeriod = '1' | '7' | '14' | '28' | '365' | 'all';

/** One page of a browse list (Nexus API v3 search). */
export interface NexusBrowsePage {
    mods: NexusMod[];
    /** Mods matching the whole search, not just this page. */
    total: number;
    /** Opaque cursor for the next page; null on the last page. */
    nextCursor: string | null;
}

/** One picture in every size Nexus serves it. All URLs are https on a Nexus Mods host. */
export interface NexusImageSet {
    /** Full size: only for the large view and the lightbox. */
    url: string;
    /** Small thumbnail: cards and the gallery strip. */
    thumbUrl: string;
    /** Large thumbnail: the gallery's main picture. */
    largeUrl: string;
    /** Server-blurred copies, shown for adult mods until revealed (the real picture is never fetched). */
    blurredThumbUrl: string | null;
    blurredLargeUrl: string | null;
}

/** A gallery picture. `before` is set when it is the "after" half of a before/after comparison. */
export interface NexusImage extends NexusImageSet {
    /** UNTRUSTED caption (may be empty). */
    title: string;
    before: NexusImageSet | null;
}

/** A mod's gallery and labels (Nexus API v3), loaded with its details. */
export interface NexusModMedia {
    /** The primary picture first, then the author's gallery order. */
    gallery: NexusImage[];
    /** UNTRUSTED tag names. */
    tags: string[];
    /** UNTRUSTED category name. */
    category: string | null;
    /**
     * The mod itself as v3 reports it (no summary or dates), so its details show without an API
     * key; null when Nexus withholds it.
     */
    details: NexusMod | null;
}

export interface NexusMod {
    modId: number;
    gameSlug: string;
    name: string;
    summary: string;
    /** Raw BBCode/HTML as returned by Nexus. UNTRUSTED — render only through the safe renderer. */
    description: string | null;
    /** Full-size primary picture (avoid in lists: use `thumbnailUrl`). */
    pictureUrl: string | null;
    /** Small thumbnail of the primary picture, for cards. */
    thumbnailUrl: string | null;
    /** The same thumbnail blurred by Nexus, for adult mods that are not revealed. */
    blurredThumbnailUrl: string | null;
    /** UNTRUSTED category name, when known. */
    category: string | null;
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

/** The files inside a Nexus upload, from Nexus's contents preview. */
/** One entry of a mod's "Requirements" on Nexus Mods. */
export interface NexusRequirement {
    /** UNTRUSTED text. */
    name: string;
    /** UNTRUSTED text: what the author wrote about it. */
    notes: string;
    /** https link (its Nexus page, or where it is hosted elsewhere). */
    url: string | null;
    /** Its Nexus Mods page, when it is a Nexus mod. */
    nexus: { game: string; modId: number } | null;
}

/** A requirement checked against one game: what it is there, and whether it is installed. */
export interface RequirementStatus extends NexusRequirement {
    /** A Nexus mod, one of the game's mod loaders, or something the app can't check (hosted elsewhere, another game's page). */
    kind: 'mod' | 'loader' | 'other';
    loader: ModloaderKind | null;
    /** Installed and switched on (true), not (false), or unknown (null, kind 'other'). */
    installed: boolean | null;
}

/** An installed mod with requirements that are not installed. */
export interface ModMissingRequirements {
    modKey: string;
    name: string;
    modId: number;
    missing: RequirementStatus[];
}

export interface NexusFileContents {
    entries: ArchiveEntry[];
    /** The list was cut short (very large or deeply nested archive). */
    truncated: boolean;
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
    /** Set when Nexus's list of the file's contents shows a game config (a game.json) rather than a mod. */
    gameConfig?: boolean;
    /**
     * Set when the link is for a collection rather than a file (`modId` and `fileId` are then 0, and
     * the link has no download key): its slug and revision, null for the newest published one.
     */
    collection?: { slug: string; revision: number | null };
    receivedAt: string;
}
