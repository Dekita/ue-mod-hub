import { join } from 'node:path';
import { AppError } from '@shared/errors';
import type { NexusFeed, NexusFile, NexusMod, NexusState, NxmRequest } from '@shared/types';
import type { Core, NexusService } from '../core';
import { redact } from '../base/logger';
import type { FetchLike } from '../net/http';
import { NexusAccountState } from './account';
import { NexusCache } from './cache';
import { NexusClient } from './client';
import { NexusData } from './data';
import { GAME_SLUG, NxmStore, parseNxmUrl } from './nxm';
import { searchMods } from './search';

export type NexusDeps = Pick<Core, 'secrets' | 'events' | 'games' | 'logger' | 'paths'>;

export interface NexusOptions {
    appVersion: string;
    fetch?: FetchLike;
    now?: () => number;
    cacheMaxEntries?: number;
    cacheWriteDelayMs?: number;
}

/** NexusService plus the commands only the IPC handlers need. */
export interface NexusServiceImpl extends NexusService {
    setApiKey(key: string): Promise<NexusState>;
    clearApiKey(): NexusState;
    feed(gameSlug: string, feed: NexusFeed, options?: { refresh?: boolean }): Promise<NexusMod[]>;
    search(gameSlug: string, query: string, offset?: number): Promise<{ mods: NexusMod[]; total: number }>;
    flushCache(): Promise<void>;
    flushCacheSync(): void;
}

function assertSlug(slug: string): string {
    if (!GAME_SLUG.test(slug)) throw new AppError('INVALID_ARGS', 'Invalid Nexus game');
    return slug;
}

function assertId(value: number): number {
    if (!Number.isSafeInteger(value) || value <= 0) throw new AppError('INVALID_ARGS', 'Invalid Nexus id');
    return value;
}

/** `core` members are read lazily (only inside methods), so this may be built before the other services. */
export function createNexusServiceImpl(core: NexusDeps, options: NexusOptions): NexusServiceImpl {
    const logger = core.logger.child('nexus');
    const now = options.now ?? Date.now;
    const fetchImpl: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
    const cache = new NexusCache({
        file: join(core.paths.stateDir, 'nexus-cache.json'),
        maxEntries: options.cacheMaxEntries,
        writeDelayMs: options.cacheWriteDelayMs,
        now,
        logger,
    });
    // The callbacks below reference each other; they only run after construction.
    const client = new NexusClient({
        appVersion: options.appVersion,
        fetch: fetchImpl,
        onRateLimits: (limits) => accountState.updateRateLimits(limits),
    });
    const accountState = new NexusAccountState({
        secrets: () => core.secrets,
        events: () => core.events,
        logger,
        client,
        onKeyChanged: () => data.forgetUserData(),
    });
    const data = new NexusData({ client, cache, requireKey: () => accountState.requireKey(), logger, now });
    const nxm = new NxmStore(now);

    async function gameIdForSlug(slug: string): Promise<string | null> {
        try {
            return (await core.games.findByNexusSlug(slug))?.id ?? null;
        } catch (error) {
            logger.warn('could not match nxm link to a game', error);
            return null;
        }
    }

    return {
        state: () => accountState.state(),
        setApiKey: (key) => accountState.setKey(key),
        clearApiKey: () => accountState.clearKey(),

        getMod: async (slug, modId, opts) => data.getMod(assertSlug(slug), assertId(modId), opts?.refresh),
        getFiles: async (slug, modId, opts): Promise<NexusFile[]> => data.getFiles(assertSlug(slug), assertId(modId), opts?.refresh),
        feed: async (slug, feed, opts) => data.feed(assertSlug(slug), feed, opts?.refresh),

        async getDownloadUrl(slug, modId, fileId, nxmKey) {
            const key = accountState.requireKey();
            const links = await client.downloadLinks(key, assertSlug(slug), assertId(modId), assertId(fileId), nxmKey);
            const url = links.map((link) => link.URI).find((uri) => uri.startsWith('https://'));
            if (!url) throw new AppError('NEXUS_ERROR', 'Nexus Mods returned no usable download link.');
            return url;
        },

        search: async (slug, query, offset = 0) => searchMods(fetchImpl, options.appVersion, { gameSlug: assertSlug(slug), query: query.trim(), offset }),

        takeNxmToken: (token) => nxm.take(token),
        pendingNxm: (): NxmRequest[] => nxm.pending(),
        dismissNxm: (token) => nxm.dismiss(token),

        receiveNxmUrl(url) {
            const parsed = parseNxmUrl(url, now());
            if (!parsed.ok) {
                logger.warn(`ignored nxm link (${parsed.reason}): ${redact(String(url).slice(0, 300))}`);
                return;
            }
            const { gameSlug, modId, fileId } = parsed.value;
            logger.info(`nxm link received for ${gameSlug} mod ${modId} file ${fileId}`);
            void gameIdForSlug(gameSlug).then((gameId) => {
                const request = nxm.add(parsed.value, gameId);
                core.events.emit('nxm.received', request);
            });
        },

        flushCache: () => cache.flush(),
        flushCacheSync: () => cache.flushSync(),
    };
}
