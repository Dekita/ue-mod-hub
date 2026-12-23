/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/nexus/v3.ts
*
* Browses mods and reads mod galleries through the Nexus Mods API v3. The key is optional: with the
* user's key Nexus applies their own adult-content preference; without one (or if Nexus rejects
* it) the request goes anonymously, so browsing never needs a key.
*
*  - `POST /v3/mods/search`: filters (game, time range), sort, cursor pages of 20, total count, and a
*    small + server-blurred thumbnail per mod.
*  - `GET /v3/games/{domain}/mods/{id}`: the primary picture and gallery, each in every size.
* Without a credential Nexus leaves adult mods out of search and withholds them (403/451) by id.
*
*/
import { z } from 'zod';
import { AppError } from '@shared/errors';
import type { NexusBrowsePage, NexusBrowsePeriod, NexusBrowseSort, NexusImage, NexusImageSet, NexusMod, NexusModMedia } from '@shared/types';
import type { FetchLike } from '../net/http';
import { nexusHeaders } from './client';
import { modPageUrl } from './map';
import { lenientArray } from './schemas';

export const NEXUS_V3_URL = 'https://api.nexusmods.com/v3';
export const BROWSE_PAGE_SIZE = 20;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const str = z.string().nullish().catch(null);
const num = z.number().nullish().catch(null);

/** Only https pictures on a Nexus Mods host are passed on (cards and galleries load nothing else). */
export function nexusImageOrNull(value: string | null | undefined): string | null {
    if (!value) return null;
    try {
        const url = new URL(value);
        const host = url.hostname.toLowerCase();
        const nexus = host === 'nexusmods.com' || host.endsWith('.nexusmods.com');
        return url.protocol === 'https:' && nexus && !url.username && !url.password ? url.href : null;
    } catch {
        return null;
    }
}

// ───────────────────────────── search ─────────────────────────────

const summarySchema = z.object({
    game_scoped_id: z.string().regex(/^\d{1,10}$/),
    name: str,
    summary: str,
    version: str,
    author: z.object({ id: str, name: str }).nullish().catch(null),
    category: z.object({ name: str }).nullish().catch(null),
    thumbnail_url: str,
    blurred_thumbnail_url: str,
    endorsements: num,
    downloads: num,
    unique_downloads: num,
    created_at: str,
    updated_at: str,
    adult: z.boolean().nullish().catch(null),
});
type Summary = z.output<typeof summarySchema>;

const searchResponseSchema = z.object({
    data: z.object({ mods: lenientArray(summarySchema) }),
    meta: z.object({ total_count: num, next_cursor: str }).nullish().catch(null),
});

export interface BrowseArgs {
    gameSlug: string;
    /** Words that must all appear in the mod name; ignored below 2 non-space characters. */
    query?: string;
    sort: NexusBrowseSort;
    period: NexusBrowsePeriod;
    cursor?: string;
    now?: number;
}

function count(value: number | null | undefined): number {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

function isoOrNull(value: string | null | undefined): string | null {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** Full-size picture next to a staticdelivery thumbnail (`…/images/thumbnails/<mod>/<file>` → `…/images/<mod>/<file>`). */
export function fullFromThumbnail(thumb: string | null): string | null {
    if (!thumb) return null;
    const full = thumb.replace(/^(https:\/\/staticdelivery\.nexusmods\.com\/mods\/\d+\/images\/)thumbnails\/(\d+\/[^/?#]+)$/, '$1$2');
    return full === thumb ? null : full;
}

/** The name search as the API takes it: trimmed, at most 100 characters, none below 2 non-space characters. */
export function searchQuery(query: string | undefined): string | undefined {
    const text = query?.trim().slice(0, 100);
    return text && text.replace(/\s/g, '').length >= 2 ? text : undefined;
}

export function mapSummary(node: Summary, gameSlug: string): NexusMod {
    const modId = Number(node.game_scoped_id);
    const thumbnailUrl = nexusImageOrNull(node.thumbnail_url);
    return {
        modId,
        gameSlug,
        name: node.name ?? `Mod ${modId}`,
        summary: node.summary ?? '',
        description: null,
        pictureUrl: fullFromThumbnail(thumbnailUrl) ?? thumbnailUrl,
        thumbnailUrl,
        blurredThumbnailUrl: nexusImageOrNull(node.blurred_thumbnail_url),
        category: node.category?.name ?? null,
        version: node.version ?? '',
        author: node.author?.name ?? '',
        uploaderName: node.author?.name ?? '',
        uploaderProfileUrl: node.author?.id && /^\d{1,12}$/.test(node.author.id) ? `https://www.nexusmods.com/users/${node.author.id}` : null,
        downloads: count(node.downloads),
        uniqueDownloads: count(node.unique_downloads),
        endorsements: count(node.endorsements),
        createdAt: isoOrNull(node.created_at),
        updatedAt: isoOrNull(node.updated_at),
        available: true,
        adult: node.adult === true,
        url: modPageUrl(gameSlug, modId),
    };
}

/**
 * The search body. A time range counts back from `now` rounded down to the hour, so the same view
 * asks the same question for an hour (the API refuses a cursor sent with different filters).
 */
export function browseBody(args: BrowseArgs): Record<string, unknown> {
    const filters: Record<string, unknown> = { games: [args.gameSlug] };
    if (args.period !== 'all') {
        const now = Math.floor((args.now ?? Date.now()) / HOUR) * HOUR;
        const gte = new Date(now - Number(args.period) * DAY).toISOString().replace(/\.\d{3}Z$/, 'Z');
        filters[args.sort === 'updated' ? 'updated_at' : 'created_at'] = { gte };
    }
    const query = searchQuery(args.query);
    return {
        ...(query ? { query } : {}),
        filters,
        sort: { field: args.sort, direction: 'desc' },
        pagination: { type: 'cursor', page_size: BROWSE_PAGE_SIZE, ...(args.cursor ? { cursor: args.cursor } : {}) },
    };
}

/** How a v3 request is sent: the app's headers, plus the user's key when there is one. */
export interface V3Options {
    appVersion: string;
    apiKey?: string | null;
    /** Told the rate limits Nexus reports on a keyed request. */
    onResponse?: (response: Response) => void;
}

async function sendOnce(fetchImpl: FetchLike, url: string, init: RequestInit, headers: Record<string, string>): Promise<Response> {
    try {
        return await fetchImpl(url, { ...init, headers, redirect: 'error', signal: AbortSignal.timeout(20_000) });
    } catch (error) {
        // The proxy from the options not being in place has its own message (settings/proxy.ts).
        if (error instanceof AppError) throw error;
        throw new AppError('NETWORK', 'Could not reach Nexus Mods. Check your connection.', { cause: error });
    }
}

/**
 * Sends with the key when there is one. A rejected key (401) is retried once without it, so a
 * stale key costs adult results, not browsing (Settings reports the bad key on its own).
 */
async function send(fetchImpl: FetchLike, url: string, init: Omit<RequestInit, 'headers'> & { headers: Record<string, string> }, options: V3Options): Promise<Response> {
    if (options.apiKey) {
        const keyed = await sendOnce(fetchImpl, url, init, { ...init.headers, apikey: options.apiKey });
        if (keyed.status !== 401) {
            options.onResponse?.(keyed);
            return keyed;
        }
        await keyed.body?.cancel().catch(() => undefined);
    }
    return sendOnce(fetchImpl, url, init, init.headers);
}

async function readJson(response: Response): Promise<unknown> {
    try {
        return await response.json();
    } catch {
        throw new AppError('NEXUS_ERROR', 'Nexus Mods sent an unreadable response.');
    }
}

export async function browseMods(fetchImpl: FetchLike, options: V3Options, args: BrowseArgs): Promise<NexusBrowsePage> {
    const response = await send(
        fetchImpl,
        `${NEXUS_V3_URL}/mods/search`,
        { method: 'POST', headers: { ...nexusHeaders(options.appVersion), 'content-type': 'application/json' }, body: JSON.stringify(browseBody(args)) },
        options,
    );
    if (response.status === 422 && args.cursor) {
        await response.body?.cancel().catch(() => undefined);
        throw new AppError('NEXUS_CURSOR_EXPIRED', 'The list changed on Nexus Mods. Starting it again from the top.');
    }
    if (response.status === 429) throw new AppError('NEXUS_RATE_LIMITED', 'Nexus Mods request limit reached. Try again later.');
    if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new AppError('NEXUS_ERROR', `Nexus Mods search failed (HTTP ${response.status}).`);
    }
    const parsed = searchResponseSchema.safeParse(await readJson(response));
    if (!parsed.success) throw new AppError('NEXUS_ERROR', 'Nexus Mods search returned an unexpected response.');
    const { mods } = parsed.data.data;
    const cursor = parsed.data.meta?.next_cursor;
    return {
        mods: mods.map((node) => mapSummary(node, args.gameSlug)),
        total: count(parsed.data.meta?.total_count),
        nextCursor: cursor && cursor.length <= 512 && mods.length > 0 ? cursor : null,
    };
}

// ───────────────────────────── gallery ─────────────────────────────

const imageSchema = z.object({
    url: str,
    thumbnail_url: str,
    large_thumbnail_url: str,
    blurred_thumbnail_url: str,
    blurred_large_thumbnail_url: str,
    title: str,
});
type RawImage = z.output<typeof imageSchema>;

const modResponseSchema = z.object({
    data: z.object({
        game_scoped_id: z.string().regex(/^\d{1,10}$/).nullish().catch(null),
        name: str,
        description: str,
        version: str,
        author: str,
        adult_content: z.boolean().nullish().catch(null),
        status: str,
        uploader: z.object({ id: str, name: str }).nullish().catch(null),
        stats: z.object({ downloads: num, unique_downloads: num, endorsements: num }).nullish().catch(null),
        category: z.object({ name: str }).nullish().catch(null),
        tags: lenientArray(z.object({ name: z.string() })).nullish().catch(null),
        primary_image: imageSchema.nullish().catch(null),
        gallery_images: lenientArray(imageSchema).nullish().catch(null),
    }),
});

/**
 * A before/after comparison's "after" picture starts its title with `[compare:<id>:<before path>]`;
 * Nexus leaves the "before" picture out of the gallery, and it sits in the same folder.
 */
const COMPARE_PREFIX = /^\[compare:\d+:(?:[^\]]*\/)?([^/\]]+)\]/;

function imageSet(raw: RawImage): NexusImageSet | null {
    const url = nexusImageOrNull(raw.url);
    const thumbUrl = nexusImageOrNull(raw.thumbnail_url) ?? url;
    const largeUrl = nexusImageOrNull(raw.large_thumbnail_url) ?? url;
    if (!url || !thumbUrl || !largeUrl) return null;
    return {
        url,
        thumbUrl,
        largeUrl,
        blurredThumbUrl: nexusImageOrNull(raw.blurred_thumbnail_url),
        blurredLargeUrl: nexusImageOrNull(raw.blurred_large_thumbnail_url),
    };
}

function swapFile(url: string, file: string): string {
    const parsed = new URL(url);
    parsed.pathname = parsed.pathname.replace(/[^/]*$/, () => encodeURIComponent(decodeURIComponent(file)));
    return parsed.href;
}

function swapSet(set: NexusImageSet, file: string): NexusImageSet {
    const swap = (value: string | null) => (value ? swapFile(value, file) : null);
    return { url: swapFile(set.url, file), thumbUrl: swapFile(set.thumbUrl, file), largeUrl: swapFile(set.largeUrl, file), blurredThumbUrl: swap(set.blurredThumbUrl), blurredLargeUrl: swap(set.blurredLargeUrl) };
}

export function mapImage(raw: RawImage): NexusImage | null {
    const set = imageSet(raw);
    if (!set) return null;
    const title = (raw.title ?? '').trim();
    const compare = COMPARE_PREFIX.exec(title);
    if (!compare?.[1]) return { ...set, title, before: null };
    let before: NexusImageSet | null = null;
    try {
        before = swapSet(set, compare[1]);
    } catch {
        before = null;
    }
    return { ...set, title: title.slice(compare[0].length).trim(), before };
}

type RawModDetails = z.output<typeof modResponseSchema>['data'];

function mapDetails(raw: RawModDetails, gameSlug: string, modId: number, primary: NexusImage | null): NexusMod {
    const uploaderId = raw.uploader?.id;
    return {
        modId,
        gameSlug,
        name: raw.name ?? `Mod ${modId}`,
        summary: '',
        description: raw.description ?? null,
        pictureUrl: primary?.url ?? null,
        thumbnailUrl: primary?.thumbUrl ?? null,
        blurredThumbnailUrl: primary?.blurredThumbUrl ?? null,
        category: raw.category?.name ?? null,
        version: raw.version ?? '',
        author: raw.author ?? '',
        uploaderName: raw.uploader?.name ?? raw.author ?? '',
        uploaderProfileUrl: uploaderId && /^\d{1,12}$/.test(uploaderId) ? `https://www.nexusmods.com/users/${uploaderId}` : null,
        downloads: count(raw.stats?.downloads),
        uniqueDownloads: count(raw.stats?.unique_downloads),
        endorsements: count(raw.stats?.endorsements),
        createdAt: null,
        updatedAt: null,
        available: raw.status ? raw.status === 'published' : true,
        adult: raw.adult_content === true,
        url: modPageUrl(gameSlug, modId),
    };
}

export function mapMedia(raw: RawModDetails, gameSlug: string, modId: number): NexusModMedia {
    const gallery = (raw.gallery_images ?? []).flatMap((image) => mapImage(image) ?? []);
    const primary = raw.primary_image ? mapImage(raw.primary_image) : null;
    const listed = primary && gallery.some((image) => image.url === primary.url || image.before?.url === primary.url);
    return {
        gallery: primary && !listed ? [primary, ...gallery] : gallery,
        tags: [...new Set((raw.tags ?? []).map((tag) => tag.name.trim()).filter(Boolean))].slice(0, 40),
        category: raw.category?.name ?? null,
        details: mapDetails(raw, gameSlug, modId, primary),
    };
}

export async function modMedia(fetchImpl: FetchLike, options: V3Options, gameSlug: string, modId: number): Promise<NexusModMedia> {
    const response = await send(fetchImpl, `${NEXUS_V3_URL}/games/${encodeURIComponent(gameSlug)}/mods/${modId}`, { method: 'GET', headers: nexusHeaders(options.appVersion) }, options);
    // Adult mods are withheld without a credential or from a user who hides them (403/451): no
    // gallery, the cards' picture stays.
    if (response.status === 403 || response.status === 404 || response.status === 451) {
        await response.body?.cancel().catch(() => undefined);
        return { gallery: [], tags: [], category: null, details: null };
    }
    if (response.status === 429) throw new AppError('NEXUS_RATE_LIMITED', 'Nexus Mods request limit reached. Try again later.');
    if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new AppError('NEXUS_ERROR', `Nexus Mods returned an error (HTTP ${response.status}).`);
    }
    const parsed = modResponseSchema.safeParse(await readJson(response));
    if (!parsed.success) throw new AppError('NEXUS_ERROR', 'Nexus Mods sent an unexpected response.');
    return mapMedia(parsed.data.data, gameSlug, modId);
}
