/** Cached access to mods, files and feeds: TTLs, stale-on-error, request de-duplication. */
import type { z } from 'zod';
import { AppError } from '@shared/errors';
import type { NexusFeed, NexusFile, NexusMod } from '@shared/types';
import type { Logger } from '../core';
import { cacheKey } from './cache';
import type { CacheKind, NexusCache } from './cache';
import type { NexusClient, RawFeed } from './client';
import { mapFile, mapMod } from './map';
import { rawFilesSchema, rawModListSchema, rawModSchema, rawTrackedSchema } from './schemas';

const HOUR = 60 * 60 * 1000;
export const TTL: Record<CacheKind, number> = { mod: 24 * HOUR, files: HOUR, feed: HOUR, tracked: HOUR };

const FEEDS: Record<Exclude<NexusFeed, 'tracked'>, RawFeed> = {
    trending: 'trending',
    latestAdded: 'latest_added',
    latestUpdated: 'latest_updated',
};

/** Errors after which a stale cache entry is better than nothing. */
const STALE_OK = new Set(['NETWORK', 'NEXUS_RATE_LIMITED']);
const MAX_TRACKED = 200;
const TRACKED_CONCURRENCY = 4;

export interface DataDeps {
    client: NexusClient;
    cache: NexusCache;
    requireKey: () => string;
    logger: Logger;
    now: () => number;
}

interface CachedRequest<S extends z.ZodType> {
    slug: string;
    kind: CacheKind;
    id: string;
    schema: S;
    fetch: (key: string) => Promise<z.output<S>>;
    refresh?: boolean;
}

export class NexusData {
    private readonly inflight = new Map<string, Promise<unknown>>();

    constructor(private readonly deps: DataDeps) {}

    private async cached<S extends z.ZodType>(request: CachedRequest<S>): Promise<z.output<S>> {
        const apiKey = this.deps.requireKey();
        const key = cacheKey(request.slug, request.kind, request.id);
        const entry = this.deps.cache.get(key);
        const stale = entry ? request.schema.safeParse(entry.value) : null;
        const fresh = entry !== null && this.deps.now() - entry.storedAt < TTL[request.kind];
        if (!request.refresh && fresh && stale?.success) return stale.data;

        const running = this.inflight.get(key);
        if (running) return running as Promise<z.output<S>>;
        const promise = request
            .fetch(apiKey)
            .then((value) => {
                this.deps.cache.set(key, value);
                return value;
            })
            .catch((error: unknown) => {
                const appError = AppError.from(error);
                if (stale?.success && STALE_OK.has(appError.code)) {
                    this.deps.logger.info(`serving stale ${request.kind} for ${request.slug} (${appError.code})`);
                    return stale.data;
                }
                throw appError;
            })
            .finally(() => this.inflight.delete(key));
        this.inflight.set(key, promise);
        return promise;
    }

    async getMod(slug: string, modId: number, refresh?: boolean): Promise<NexusMod> {
        const raw = await this.cached({
            slug,
            kind: 'mod',
            id: String(modId),
            schema: rawModSchema,
            fetch: (key) => this.deps.client.mod(key, slug, modId),
            refresh,
        });
        return mapMod(raw, slug);
    }

    async getFiles(slug: string, modId: number, refresh?: boolean): Promise<NexusFile[]> {
        const raw = await this.cached({
            slug,
            kind: 'files',
            id: String(modId),
            schema: rawFilesSchema,
            fetch: (key) => this.deps.client.files(key, slug, modId),
            refresh,
        });
        return raw.files.map(mapFile);
    }

    async feed(slug: string, feed: NexusFeed, refresh?: boolean): Promise<NexusMod[]> {
        if (feed === 'tracked') return this.tracked(slug, refresh);
        const rawFeed = FEEDS[feed];
        const raw = await this.cached({
            slug,
            kind: 'feed',
            id: rawFeed,
            schema: rawModListSchema,
            fetch: (key) => this.deps.client.feed(key, slug, rawFeed),
            refresh,
        });
        return raw.map((mod) => mapMod(mod, slug));
    }

    private async tracked(slug: string, refresh?: boolean): Promise<NexusMod[]> {
        const list = await this.cached({
            slug,
            kind: 'tracked',
            id: 'list',
            schema: rawTrackedSchema,
            fetch: async (key) => {
                const all = await this.deps.client.tracked(key);
                return all.filter((entry) => entry.domain_name.toLowerCase() === slug);
            },
            refresh,
        });
        const ids = [...new Set(list.map((entry) => entry.mod_id))].slice(0, MAX_TRACKED);
        const results: (NexusMod | null)[] = new Array<NexusMod | null>(ids.length).fill(null);
        let next = 0;
        const stop: { error: AppError | null } = { error: null };
        const worker = async (): Promise<void> => {
            while (next < ids.length && !stop.error) {
                const index = next++;
                const modId = ids[index];
                if (modId === undefined) continue;
                try {
                    results[index] = await this.getMod(slug, modId);
                } catch (error) {
                    const appError = AppError.from(error);
                    // A removed/hidden tracked mod is skipped; anything account- or quota-wide stops the load.
                    if (appError.code !== 'NOT_FOUND' && appError.code !== 'NEXUS_ERROR') stop.error = appError;
                }
            }
        };
        await Promise.all(Array.from({ length: Math.min(TRACKED_CONCURRENCY, ids.length) }, worker));
        if (stop.error) throw stop.error;
        return results.filter((mod): mod is NexusMod => mod !== null);
    }

    /** Drops per-user data (tracked lists) after the API key changes. */
    forgetUserData(): void {
        this.deps.cache.deleteWhere((key) => key.split('|')[1] === 'tracked');
    }
}
