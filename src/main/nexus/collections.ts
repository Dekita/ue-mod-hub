/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/nexus/collections.ts
*
* Collections published on Nexus Mods, from the public GraphQL API: a game's collections as a
* browse list (sorted, searched, in pages), and one revision of a collection with the mod files it
* lists. Reading them needs no key. Answers are kept in memory for a few minutes.
*
* Nexus says this part of its API is still changing, so every answer is checked: an envelope of the
* wrong shape is an error with a plain message, a single field of the wrong type becomes empty, and
* a malformed list item is dropped.
*
* Only what a revision lists is read here. Its downloadable bundle (installer choices, bundled
* files, the order mods load in) is not.
*
*/
import { z } from 'zod';
import { AppError } from '@shared/errors';
import { cleanSummary, cleanVersion, decodeEntities } from '@shared/text';
import type { NexusCollection, NexusCollectionMod, NexusCollectionRevision, NexusCollectionSort, NexusCollectionsPage } from '@shared/types';
import type { FetchLike } from '../net/http';
import { toNetworkError } from '../net/http';
import { lenientArray } from './schemas';
import { nexusImageOrNull } from './v3';

const GRAPHQL_URL = 'https://api.nexusmods.com/v2/graphql';
const TIMEOUT_MS = 20_000;
const KEEP_MS = 5 * 60_000;
const MAX_KEPT = 60;
export const COLLECTIONS_PAGE_SIZE = 20;
/** Paging stops here: further in, a search is the way. */
const MAX_OFFSET = 2000;
const MAX_MODS = 1000;

const REVISION_QUERY = `query Rev($slug: String!, $revision: Int, $viewAdultContent: Boolean) {
  collectionRevision(slug: $slug, revision: $revision, viewAdultContent: $viewAdultContent) {
    id revisionNumber adultContent revisionStatus modCount totalSize
    collection { id slug name summary endorsements totalDownloads
      game { id domainName name } user { name memberId } tileImage { url }
      latestPublishedRevision { revisionNumber } }
    externalResources { id name resourceType resourceUrl optional }
    modFiles { fileId optional updatePolicy
      file { fileId modId name version size
        mod { modId name summary author version adultContent game { domainName } } } }
  }
}`;

const BROWSE_QUERY = `query Collections($filter: CollectionsSearchFilter, $sort: [CollectionsSearchSort!], $offset: Int, $count: Int) {
  collectionsV2(filter: $filter, sort: $sort, offset: $offset, count: $count) {
    totalCount
    nodes { id slug name summary endorsements totalDownloads category { name } game { domainName } user { name }
      tileImage { url thumbnailUrl(size: med) }
      latestPublishedRevision { revisionNumber adultContent modCount totalSize updatedAt } }
  }
}`;

const str = z.string().nullish().catch(null);
const num = z.union([z.number(), z.string().regex(/^\d{1,15}$/)]).nullish().catch(null);
const bool = z.boolean().nullish().catch(null);
const named = z.object({ name: str }).nullish().catch(null);
const gameSchema = z.object({ domainName: str }).nullish().catch(null);

const browseNodeSchema = z.object({
    slug: z.string().regex(/^\w{1,40}$/),
    name: str,
    summary: str,
    endorsements: num,
    totalDownloads: num,
    category: named,
    game: gameSchema,
    user: named,
    tileImage: z.object({ url: str, thumbnailUrl: str }).nullish().catch(null),
    latestPublishedRevision: z.object({ revisionNumber: num, adultContent: bool, modCount: num, totalSize: num, updatedAt: str }).nullish().catch(null),
});
type BrowseNode = z.output<typeof browseNodeSchema>;

export const collectionsResponseSchema = z.object({
    data: z.object({ collectionsV2: z.object({ totalCount: num, nodes: lenientArray(browseNodeSchema) }) }),
});

const modFileSchema = z.object({
    fileId: num,
    optional: bool,
    file: z
        .object({
            fileId: num,
            modId: num,
            name: str,
            version: str,
            size: num,
            mod: z.object({ modId: num, name: str, version: str, adultContent: bool, game: gameSchema }).nullish().catch(null),
        })
        .nullish()
        .catch(null),
});

const revisionSchema = z.object({
    revisionNumber: z.number().int().positive(),
    adultContent: bool,
    modCount: num,
    totalSize: num,
    collection: z.object({
        slug: z.string().regex(/^\w{1,40}$/),
        name: str,
        summary: str,
        endorsements: num,
        totalDownloads: num,
        game: gameSchema,
        user: named,
        tileImage: z.object({ url: str }).nullish().catch(null),
        latestPublishedRevision: z.object({ revisionNumber: num }).nullish().catch(null),
    }),
    externalResources: lenientArray(z.object({ name: str, resourceUrl: str, optional: bool })).nullish().catch(null),
    modFiles: lenientArray(modFileSchema).nullish().catch(null),
});
type RawRevision = z.output<typeof revisionSchema>;

export const revisionResponseSchema = z.object({
    data: z.object({ collectionRevision: revisionSchema.nullish() }).nullish(),
    errors: lenientArray(z.object({ message: str })).nullish().catch(null),
});

function count(value: number | string | null | undefined): number {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function isoOrNull(value: string | null | undefined): string | null {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

const line = (value: string | null | undefined, max: number): string => decodeEntities(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** An https link without credentials, else null. */
function httpsLink(value: string | null | undefined): string | null {
    if (!value) return null;
    try {
        const url = new URL(value.trim());
        return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
    } catch {
        return null;
    }
}

/** The collection's page on nexusmods.com, at one revision when given. */
export function collectionPageUrl(gameSlug: string, slug: string, revision?: number | null): string {
    const base = `https://www.nexusmods.com/games/${gameSlug}/collections/${slug}`;
    return revision ? `${base}/revisions/${revision}` : base;
}

export function mapCollection(node: BrowseNode, gameSlug: string): NexusCollection {
    const latest = node.latestPublishedRevision;
    const tileUrl = nexusImageOrNull(node.tileImage?.url);
    return {
        slug: node.slug,
        gameSlug,
        name: line(node.name, 200) || node.slug,
        summary: cleanSummary(node.summary).slice(0, 1000),
        author: line(node.user?.name, 100),
        category: line(node.category?.name, 100) || null,
        endorsements: count(node.endorsements),
        downloads: count(node.totalDownloads),
        tileUrl,
        thumbnailUrl: nexusImageOrNull(node.tileImage?.thumbnailUrl) ?? tileUrl,
        revision: count(latest?.revisionNumber) || null,
        modCount: count(latest?.modCount),
        sizeBytes: count(latest?.totalSize),
        updatedAt: isoOrNull(latest?.updatedAt),
        adult: latest?.adultContent === true,
        url: collectionPageUrl(gameSlug, node.slug),
    };
}

/**
 * A revision as the app uses it: its mods of this game in the listed order (each file once), and
 * what it lists that cannot be brought in: things hosted elsewhere, files that are gone from Nexus
 * Mods, and mods of another game's page.
 */
export function mapRevision(raw: RawRevision, gameSlug: string): NexusCollectionRevision {
    const mods: NexusCollectionMod[] = [];
    const otherGames: string[] = [];
    const seen = new Set<string>();
    let deletedFiles = 0;
    for (const entry of raw.modFiles ?? []) {
        const file = entry.file;
        const modId = count(file?.modId ?? file?.mod?.modId);
        const fileId = count(file?.fileId ?? entry.fileId);
        if (!file || !modId || !fileId) {
            deletedFiles++;
            continue;
        }
        const name = line(file.mod?.name, 200) || line(file.name, 200) || `Mod ${modId}`;
        const domain = file.mod?.game?.domainName?.toLowerCase();
        if (domain && domain !== gameSlug) {
            otherGames.push(name);
            continue;
        }
        if (seen.has(`${modId}:${fileId}`) || mods.length >= MAX_MODS) continue;
        seen.add(`${modId}:${fileId}`);
        mods.push({
            modId,
            fileId,
            name,
            version: cleanVersion(file.version ?? file.mod?.version).slice(0, 100),
            // Nexus gives a file's size in kB.
            sizeBytes: count(file.size) * 1024,
            optional: entry.optional === true,
            adult: file.mod?.adultContent === true,
        });
    }
    const external = (raw.externalResources ?? []).flatMap((resource) => {
        const url = httpsLink(resource.resourceUrl);
        const name = line(resource.name, 200) || url;
        return name ? [{ name, url, optional: resource.optional === true }] : [];
    });
    const c = raw.collection;
    const tileUrl = nexusImageOrNull(c.tileImage?.url);
    return {
        collection: {
            slug: c.slug,
            gameSlug,
            name: line(c.name, 200) || c.slug,
            summary: cleanSummary(c.summary).slice(0, 1000),
            author: line(c.user?.name, 100),
            category: null,
            endorsements: count(c.endorsements),
            downloads: count(c.totalDownloads),
            tileUrl,
            thumbnailUrl: tileUrl,
            revision: raw.revisionNumber,
            modCount: count(raw.modCount) || mods.length,
            sizeBytes: count(raw.totalSize) || mods.reduce((sum, mod) => sum + mod.sizeBytes, 0),
            updatedAt: null,
            adult: raw.adultContent === true,
            url: collectionPageUrl(gameSlug, c.slug, raw.revisionNumber),
        },
        revision: raw.revisionNumber,
        latestRevision: count(c.latestPublishedRevision?.revisionNumber) || null,
        mods,
        external: external.slice(0, 200),
        deletedFiles,
        otherGames: otherGames.slice(0, 200),
    };
}

export interface BrowseCollectionsArgs {
    sort: NexusCollectionSort;
    /** Words to look for; ignored below 2 non-space characters. */
    search?: string;
    offset?: number;
}

const SORT_FIELDS: Record<NexusCollectionSort, string> = { endorsements: 'endorsements', downloads: 'downloads', updated: 'updatedAt' };

/** The browse request's variables. Without a key adult collections are left out, as they are for mods. */
export function browseVariables(gameSlug: string, args: BrowseCollectionsArgs, signedIn: boolean): Record<string, unknown> {
    const search = args.search?.trim().slice(0, 100);
    const equals = (value: unknown) => [{ op: 'EQUALS', value }];
    return {
        count: COLLECTIONS_PAGE_SIZE,
        offset: args.offset ?? 0,
        filter: {
            op: 'AND',
            gameDomain: equals(gameSlug),
            collectionStatus: equals('listed'),
            ...(signedIn ? {} : { adultContent: equals(false) }),
            ...(search && search.replace(/\s/g, '').length >= 2 ? { generalSearch: [{ op: 'WILDCARD', value: search }] } : {}),
        },
        sort: [{ [SORT_FIELDS[args.sort]]: { direction: 'DESC' } }],
    };
}

/** Looks collections up on Nexus Mods and remembers the answers for a few minutes. */
export class NexusCollections {
    private readonly kept = new Map<string, { at: number; value: NexusCollectionsPage | NexusCollectionRevision }>();

    constructor(
        private readonly fetchImpl: FetchLike,
        /** The app's headers, with the user's key when there is one. */
        private readonly headers: () => Record<string, string>,
        private readonly now: () => number = Date.now,
    ) {}

    /** A page of the game's listed collections. */
    async browse(gameSlug: string, args: BrowseCollectionsArgs): Promise<NexusCollectionsPage> {
        const offset = args.offset ?? 0;
        if (!Number.isSafeInteger(offset) || offset < 0 || offset > MAX_OFFSET) throw new AppError('INVALID_ARGS', 'Invalid page of collections');
        const signedIn = this.signedIn();
        const variables = browseVariables(gameSlug, { ...args, offset }, signedIn);
        return this.remember(`browse:${gameSlug}:${signedIn}:${JSON.stringify(variables)}`, async () => {
            const json = await this.post(BROWSE_QUERY, variables, 'Looking up collections on Nexus Mods');
            const parsed = collectionsResponseSchema.safeParse(json);
            if (!parsed.success) throw new AppError('NEXUS_ERROR', 'Nexus Mods sent an unexpected list of collections. Its collections API may have changed.');
            const { nodes, totalCount } = parsed.data.data.collectionsV2;
            const total = Math.max(count(totalCount), offset + nodes.length);
            const next = offset + COLLECTIONS_PAGE_SIZE;
            return {
                collections: nodes.map((node) => mapCollection(node, gameSlug)),
                total,
                nextOffset: nodes.length > 0 && next < total && next <= MAX_OFFSET ? next : null,
            };
        });
    }

    /** One revision of a collection; `revision` null for the newest published one. Throws NOT_FOUND when Nexus has none to show. */
    async revision(gameSlug: string, slug: string, revision: number | null): Promise<NexusCollectionRevision> {
        const signedIn = this.signedIn();
        return this.remember(`revision:${gameSlug}:${slug}:${revision ?? 'latest'}:${signedIn}`, async () => {
            // Adult collections follow the account, as adult mods do: without a key Nexus is not asked for them.
            const json = await this.post(REVISION_QUERY, { slug, ...(revision === null ? {} : { revision }), viewAdultContent: signedIn }, 'Looking up the collection on Nexus Mods');
            const parsed = revisionResponseSchema.safeParse(json);
            if (!parsed.success) throw new AppError('NEXUS_ERROR', 'Nexus Mods sent an unexpected answer for this collection. Its collections API may have changed.');
            const raw = parsed.data.data?.collectionRevision;
            if (!raw) {
                throw new AppError(
                    'NOT_FOUND',
                    signedIn
                        ? 'Nexus Mods has no such collection or revision. It may have been removed, or your Nexus Mods account hides adult content.'
                        : 'Nexus Mods has no such collection or revision. It may have been removed, or it is marked as adult content, which needs your Nexus Mods account.',
                );
            }
            const domain = raw.collection.game?.domainName?.toLowerCase();
            if (domain && domain !== gameSlug) throw new AppError('INVALID_ARGS', `This collection is for a different game (${domain}).`);
            return mapRevision(raw, gameSlug);
        });
    }

    private signedIn(): boolean {
        return Boolean(this.headers().apikey);
    }

    private async remember<T extends NexusCollectionsPage | NexusCollectionRevision>(key: string, load: () => Promise<T>): Promise<T> {
        const hit = this.kept.get(key);
        if (hit && this.now() - hit.at < KEEP_MS) return hit.value as T;
        const value = await load();
        this.kept.delete(key);
        this.kept.set(key, { at: this.now(), value });
        while (this.kept.size > MAX_KEPT) {
            const oldest = this.kept.keys().next().value;
            if (oldest === undefined) break;
            this.kept.delete(oldest);
        }
        return value;
    }

    private async post(query: string, variables: Record<string, unknown>, what: string): Promise<unknown> {
        let response: Response;
        try {
            response = await this.fetchImpl(GRAPHQL_URL, {
                method: 'POST',
                headers: { ...this.headers(), 'content-type': 'application/json' },
                body: JSON.stringify({ query, variables }),
                redirect: 'error',
                signal: AbortSignal.timeout(TIMEOUT_MS),
            });
        } catch (error) {
            throw toNetworkError(error, GRAPHQL_URL, undefined, what);
        }
        if (response.status === 429) {
            await response.body?.cancel().catch(() => undefined);
            throw new AppError('NEXUS_RATE_LIMITED', 'Nexus Mods request limit reached. Try again later.');
        }
        if (!response.ok) {
            await response.body?.cancel().catch(() => undefined);
            throw new AppError('NEXUS_ERROR', `Nexus Mods returned an error looking up collections (HTTP ${response.status}).`);
        }
        try {
            return await response.json();
        } catch {
            throw new AppError('NEXUS_ERROR', 'Nexus Mods sent an unreadable response.');
        }
    }
}
