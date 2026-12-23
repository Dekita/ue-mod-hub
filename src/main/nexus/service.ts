/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/nexus/service.ts
* 
* Implements the Nexus service plus the extra commands that only the IPC handlers need.
* 
*/
import { join } from 'node:path';
import { AppError } from '@shared/errors';
import type { GameDefinition, ModloaderKind, ModloaderSource, NexusBrowsePage, NexusCollectionsPage, NexusFile, NexusFileContents, NexusMod, NexusModMedia, NexusState, NxmRequest } from '@shared/types';
import type { Core, NexusService } from '../core';
import { redact } from '../base/logger';
import type { FetchLike } from '../net/http';
import { NexusAccountState } from './account';
import { NexusCache } from './cache';
import { NexusClient, NxmLinkRefused, nexusHeaders, readRateLimits } from './client';
import { FileLocator, firstFileContents, legacyPreviewUrl, manifestUrl } from './contents';
import { RequirementsLookup } from './requirements';
import { NexusData } from './data';
import { COLLECTION_SLUG, GAME_SLUG, NxmStore, parseNxmLink } from './nxm';
import { NexusCollections } from './collections';
import type { BrowseCollectionsArgs } from './collections';
import { browseMods, modMedia } from './v3';
import type { BrowseArgs, V3Options } from './v3';
import { createDraft, uploadBundle } from './publish';
import type { PublishOptions } from './publish';

export type NexusDeps = Pick<Core, 'secrets' | 'events' | 'games' | 'logger' | 'paths' | 'settings'>;

export interface NexusOptions {
    appVersion: string;
    fetch?: FetchLike;
    now?: () => number;
    cacheMaxEntries?: number;
    cacheWriteDelayMs?: number;
    /** Waits before asking Nexus for a download link again after a failed try (default 1s, then 2.5s). */
    linkRetryDelaysMs?: readonly number[];
}

/** Nexus sometimes answers a download-link request with 404 or a server error, then gives the link on the next try. */
const RETRYABLE_LINK_ERRORS = new Set(['NOT_FOUND', 'NEXUS_ERROR', 'NETWORK']);

/** NexusService plus the commands only the IPC handlers need. */
export interface NexusServiceImpl extends NexusService {
    setApiKey(key: string): Promise<NexusState>;
    clearApiKey(): NexusState;
    /** The user's tracked mods for the game (REST v1, needs the key). */
    tracked(gameSlug: string, options?: { refresh?: boolean }): Promise<NexusMod[]>;
    /** A page of the game's mods, sorted and filtered, optionally by name (API v3; key optional). */
    browse(gameSlug: string, args: Omit<BrowseArgs, 'gameSlug' | 'now'>): Promise<NexusBrowsePage>;
    /** A mod's gallery, tags and category (API v3; key optional). */
    media(gameSlug: string, modId: number): Promise<NexusModMedia>;
    /** A page of the collections published for the game on Nexus Mods (public API; key optional). */
    browseCollections(gameSlug: string, args: BrowseCollectionsArgs): Promise<NexusCollectionsPage>;
    /** The files inside one upload, from Nexus's manifest (newer uploads) or contents preview (older ones); null when Nexus has neither. */
    fileContents(gameSlug: string, modId: number, fileId: number): Promise<NexusFileContents | null>;
    flushCache(): Promise<void>;
    flushCacheSync(): void;
}

/**
 * The loader whose Nexus source is this mod page, or one of its parts' pages (e.g. DNA's per-game
 * profile), if any game config lists one. Switched-off loaders count: one installed by hand can still
 * take a part's download.
 */
export function modloaderKindForNxm(catalog: readonly GameDefinition[], gameSlug: string, modId: number): ModloaderKind | null {
    const slug = gameSlug.toLowerCase();
    const isPage = (sources: readonly ModloaderSource[]) => sources.some((s) => s.type === 'nexus' && s.game.toLowerCase() === slug && s.modId === modId);
    for (const game of catalog) {
        for (const variant of Object.values(game.variants)) {
            for (const spec of [...variant.modloaders, ...(variant.hiddenModloaders ?? [])]) {
                if (isPage(spec.sources) || spec.parts?.some((part) => isPage(part.sources))) return spec.kind;
            }
        }
    }
    return null;
}

function assertSlug(slug: string): string {
    if (!GAME_SLUG.test(slug)) throw new AppError('INVALID_ARGS', 'Invalid Nexus game');
    return slug;
}

function assertCollectionSlug(slug: string): string {
    if (!COLLECTION_SLUG.test(slug)) throw new AppError('INVALID_ARGS', 'Invalid Nexus collection');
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
        now,
    });
    const data = new NexusData({ client, cache, requireKey: () => accountState.requireKey(), logger, now });
    const nxm = new NxmStore(now);
    const graphqlHeaders = (): Record<string, string> => {
        const key = accountState.optionalKey();
        return key ? { ...nexusHeaders(options.appVersion), apikey: key } : nexusHeaders(options.appVersion);
    };
    const locator = new FileLocator(fetchImpl, graphqlHeaders);
    const requirementsLookup = new RequirementsLookup(fetchImpl, graphqlHeaders, now);
    const collections = new NexusCollections(fetchImpl, graphqlHeaders, now);
    /** Set by the mods service: takes a mod file's link a collection preview is waiting for. */
    let claimNxm: ((request: NxmRequest) => boolean) | null = null;

    /** v3 requests carry the key when there is one, so the user's adult-content preference applies. */
    function v3Options(): V3Options {
        return {
            appVersion: options.appVersion,
            apiKey: accountState.optionalKey(),
            onResponse: (response) => {
                const limits = readRateLimits(response);
                if (limits) accountState.updateRateLimits(limits);
            },
        };
    }

    /** Publishing writes to the user's account: it needs a key Nexus has confirmed, not only a stored one. */
    function publishOptions(): PublishOptions {
        const apiKey = accountState.requireKey();
        if (!accountState.snapshot().account) throw new AppError('NEXUS_KEY_INVALID', 'Nexus Mods has not confirmed your API key. Check it in Settings, then try again.');
        return { appVersion: options.appVersion, apiKey, onResponse: v3Options().onResponse };
    }

    async function gameIdForSlug(slug: string): Promise<string | null> {
        try {
            return (await core.games.findByNexusSlug(slug))?.id ?? null;
        } catch (error) {
            logger.warn('could not match nxm link to a game', error);
            return null;
        }
    }

    /** True when Nexus's contents list of the file shows a game.json at its top (or in its one folder). Never throws; gives up after a few seconds. */
    async function isGameConfigFile(slug: string, modId: number, fileId: number): Promise<boolean> {
        const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), 6000));
        try {
            const contents = await Promise.race([service.fileContents(slug, modId, fileId), timeout]);
            const files = (contents?.entries ?? []).filter((e) => !e.isDirectory).map((e) => e.path.toLowerCase());
            return files.includes('game.json') || (files.filter((p) => /^[^/]+\/game\.json$/.test(p)).length === 1 && files.every((p) => p.split('/').length <= 2));
        } catch {
            return false;
        }
    }

    /** Where an nxm link belongs: a mod loader release listed in a game config, else a mod of the slug's game. */
    async function routeNxm(slug: string, modId: number): Promise<{ gameId: string | null; modloaderKind: ModloaderKind | null }> {
        let kind: ModloaderKind | null = null;
        try {
            kind = modloaderKindForNxm(core.games.catalog(), slug, modId);
        } catch (error) {
            logger.warn('could not read the game catalog for an nxm link', error);
        }
        if (!kind) return { gameId: await gameIdForSlug(slug), modloaderKind: null };
        try {
            const supporting = (await core.games.summaries()).filter((game) => game.loaders.includes(kind));
            const activeId = core.settings.get().activeGameId;
            const game = supporting.find((g) => g.id === activeId) ?? supporting[0] ?? null;
            return { gameId: game?.id ?? null, modloaderKind: kind };
        } catch (error) {
            logger.warn('could not match nxm link to a game', error);
            return { gameId: null, modloaderKind: kind };
        }
    }

    const service: NexusServiceImpl = {
        state: () => accountState.state(),
        setApiKey: (key) => accountState.setKey(key),
        clearApiKey: () => accountState.clearKey(),

        getMod: async (slug, modId, opts) => data.getMod(assertSlug(slug), assertId(modId), opts?.refresh),
        getFiles: async (slug, modId, opts): Promise<NexusFile[]> => data.getFiles(assertSlug(slug), assertId(modId), opts?.refresh),
        tracked: async (slug, opts) => data.tracked(assertSlug(slug), opts?.refresh),

        async getDownloadUrl(slug, modId, fileId, nxmKey) {
            const key = accountState.requireKey();
            const game = assertSlug(slug);
            assertId(modId);
            assertId(fileId);
            const delays = options.linkRetryDelaysMs ?? [1000, 2500];
            let links: Awaited<ReturnType<typeof client.downloadLinks>>;
            for (let attempt = 0; ; attempt++) {
                try {
                    links = await client.downloadLinks(key, game, modId, fileId, nxmKey);
                    break;
                } catch (error) {
                    if (error instanceof NxmLinkRefused) {
                        // Trying the same link again cannot work: it is dropped, so nothing offers it again.
                        if (nxmKey) nxm.refuse(nxmKey.key);
                        throw error;
                    }
                    const code = error instanceof AppError ? error.code : '';
                    const wait = delays[attempt];
                    if (!RETRYABLE_LINK_ERRORS.has(code) || wait === undefined) {
                        if (code !== 'NOT_FOUND') throw error;
                        throw new AppError(
                            'NOT_FOUND',
                            'Nexus Mods did not give a download link for this file. Try again in a minute; if it keeps failing, the file may have been removed from the mod page.',
                        );
                    }
                    logger.warn(`download link for ${game} mod ${modId} file ${fileId} failed (${code}); trying again`);
                    await new Promise((done) => setTimeout(done, wait));
                }
            }
            const url = links.map((link) => link.URI).find((uri) => uri.startsWith('https://'));
            if (!url) throw new AppError('NEXUS_ERROR', 'Nexus Mods returned no usable download link.');
            return url;
        },

        browse: async (slug, args) => browseMods(fetchImpl, v3Options(), { ...args, gameSlug: assertSlug(slug), now: now() }),
        media: async (slug, modId) => modMedia(fetchImpl, v3Options(), assertSlug(slug), assertId(modId)),
        async fileContents(slug, modId, fileId) {
            const game = assertSlug(slug);
            assertId(modId);
            assertId(fileId);
            const located = await locator.locate(game, modId, fileId).catch((error: unknown) => {
                logger.warn(`could not look up file ${fileId} of ${game} mod ${modId}`, error);
                return null;
            });
            // The v1 file list needs the key; without one the GraphQL lookup alone decides.
            const listed = accountState.optionalKey() ? await data.contentsUrl(game, modId, fileId).catch(() => null) : null;
            return firstFileContents(fetchImpl, [manifestUrl(located?.uri), listed, located ? legacyPreviewUrl(located.gameId, modId, located.uri) : null]);
        },

        requirements: async (mods, opts) => requirementsLookup.of(mods.map((m) => ({ game: assertSlug(m.game.toLowerCase()), modId: assertId(m.modId) })), opts?.refresh),
        nxmGrant: (token) => nxm.grant(token),
        nxmStarted: (token) => nxm.start(token),
        nxmUsed: (token) => nxm.dismiss(token),
        nxmFailed(token, error) {
            // Stopped by the user: they do not want the download, so the link is not offered again.
            if (AppError.from(error).code === 'CANCELLED') {
                nxm.dismiss(token);
                return;
            }
            const request = nxm.fail(token);
            if (request) core.events.emit('nxm.received', request);
        },
        pendingNxm: (): NxmRequest[] => nxm.pending(),
        dismissNxm: (token) => nxm.dismiss(token),

        claimNxmWith(claim) {
            claimNxm = claim;
        },
        collectionRevision: async (slug, collection, revision) => collections.revision(assertSlug(slug), assertCollectionSlug(collection), revision === null ? null : assertId(revision)),
        browseCollections: async (slug, args) => collections.browse(assertSlug(slug), args),

        receiveNxmUrl(url) {
            const parsed = parseNxmLink(url, now());
            if (!parsed.ok) {
                logger.warn(`ignored nxm link (${parsed.reason}): ${redact(String(url).slice(0, 300))}`);
                return;
            }
            if (parsed.kind === 'collection') {
                // A collection link carries no key: what it names is public, and nothing is downloaded until the user has seen it.
                const collection = parsed.value;
                logger.info(`nxm link received for ${collection.gameSlug} collection ${collection.slug} revision ${collection.revision ?? 'latest'}`);
                void gameIdForSlug(collection.gameSlug).then((gameId) => core.events.emit('nxm.received', nxm.addCollection(collection, gameId)));
                return;
            }
            const { gameSlug, modId, fileId } = parsed.value;
            logger.info(`nxm link received for ${gameSlug} mod ${modId} file ${fileId}`);
            void Promise.all([routeNxm(gameSlug, modId), isGameConfigFile(gameSlug, modId, fileId)]).then(([{ gameId, modloaderKind }, gameConfig]) => {
                if (modloaderKind) logger.info(`nxm link is a ${modloaderKind} release`);
                if (gameConfig) logger.info('nxm link is a game config');
                const request = nxm.add(parsed.value, gameId, modloaderKind, !modloaderKind && gameConfig);
                // A file a collection preview is waiting for goes straight to it: the user asked for it there.
                if (request && claimNxm?.(request)) {
                    logger.info('nxm link taken by the collection that waits for it');
                    return;
                }
                // The same token again for a link that was already waiting: the renderer keeps its one prompt.
                if (request) core.events.emit('nxm.received', request);
                else logger.info('nxm link ignored: that file is being downloaded');
            });
        },

        uploadCollectionBundle: async (archivePath, fileName, opts) => uploadBundle(fetchImpl, { ...publishOptions(), signal: opts?.signal, onStep: opts?.onStep }, archivePath, fileName),
        createCollectionDraft: async (request) => createDraft(fetchImpl, publishOptions(), request),

        flushCache: () => cache.flush(),
        flushCacheSync: () => cache.flushSync(),
    };
    return service;
}
