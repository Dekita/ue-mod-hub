/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/nexus/data.ts
* 
* Gives cached access to Nexus mods, files and the tracked list (REST v1, with the user's key) with
* TTLs, stale-on-error fallback and request de-duplication. Browsing and galleries are v3 (v3.ts).
* 
*/
import type { z } from 'zod';
import { AppError } from '@shared/errors';
import type { NexusFile, NexusMod } from '@shared/types';
import type { Logger } from '../core';
import { cacheKey } from './cache';
import type { CacheKind, NexusCache } from './cache';
import type { NexusClient } from './client';
import { contentsUrlOrNull } from './contents';
import { mapFile, mapMod } from './map';
import { rawFilesSchema, rawModSchema, rawTrackedSchema } from './schemas';

const HOUR = 60 * 60 * 1000;
export const TTL: Record<CacheKind, number> = { mod: 24 * HOUR, files: HOUR, tracked: HOUR };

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
        return (await this.rawFiles(slug, modId, refresh)).files.map(mapFile);
    }

    /** The contents preview link Nexus lists for one file (https on nexusmods.com only), or null. */
    async contentsUrl(slug: string, modId: number, fileId: number): Promise<string | null> {
        const file = (await this.rawFiles(slug, modId)).files.find((f) => f.file_id === fileId);
        return contentsUrlOrNull(file?.content_preview_link);
    }

    private async rawFiles(slug: string, modId: number, refresh?: boolean) {
        return this.cached({
            slug,
            kind: 'files',
            id: String(modId),
            schema: rawFilesSchema,
            fetch: (key) => this.deps.client.files(key, slug, modId),
            refresh,
        });
    }

    /** The user's tracked mods for this game (up to 200), each loaded through the mod cache. */
    async tracked(slug: string, refresh?: boolean): Promise<NexusMod[]> {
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
