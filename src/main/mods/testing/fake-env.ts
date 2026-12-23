/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/testing/fake-env.ts
* 
* Provides a fake Core for tests with real jobs and archives but fake games, Nexus and downloads in a
* temp dir.
* 
* A Core for tests: real jobs/archives, fake games/nexus/downloads, everything inside one temp dir.
* 
*/
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { AppError } from '@shared/errors';
import type { EventName } from '@shared/contract';
import type { ManagedGame, ModloaderKind, ModloaderStatus, NexusCollectionRevision, NexusFile, NexusMod, NexusRequirement, NexusState, NxmRequest } from '@shared/types';
import type { Core, GamePaths, JobsService, NexusService, ResolvedGame } from '../../core';
import { createArchiveService } from '../../archive';
import { createJobsService } from '../../base/jobs';
import { nullLogger } from '../../base/logger';
import { summaryOfManaged } from '../../games/summary';
import { createFakeCore } from '../../testing/fake-core';
import { gamePaths } from './game-paths';

export const GAME_ID = 'palworld.steam.game';

export interface FakeNexusFile {
    file: NexusFile;
    /** Archive bytes served for this file. */
    archive: Buffer;
}

export interface FakeEnv {
    core: Core;
    dir: string;
    gameRoot: string;
    paths: GamePaths;
    /** The game `games.resolve` returns (tests may change its definition, e.g. its install rules). */
    game: ResolvedGame;
    cacheDir: string;
    tempDir: string;
    events: { event: EventName; payload: unknown }[];
    /** Nexus files by modId. */
    nexusFiles: Map<number, FakeNexusFile[]>;
    /** Requirements Nexus lists, by "<game>:<modId>". */
    nexusRequirements: Map<string, NexusRequirement[]>;
    nexusState: NexusState;
    downloads: string[];
    failDownloads: Set<number>;
    /** The game's mod loaders as `modloader.status` reports them (empty unless a test fills it). */
    modloaders: ModloaderStatus[];
    /** Loaders installed through `modloader.installWithin`, in order; each is then reported as installed. */
    loaderInstalls: ModloaderKind[];
    /** Makes `modloader.installWithin` fail. */
    failLoaderInstall: boolean;
    nxmTokens: Map<string, { gameSlug: string; modId: number; fileId: number; key: string; expires: number }>;
    /** Collection revisions Nexus has, by "<slug>:<revision>" (and "<slug>:latest"). */
    nexusCollections: Map<string, NexusCollectionRevision>;
    /** A mod file's link arrives, as the Nexus service hands it to whoever claims links. True when it was taken. */
    receiveNxm(request: NxmRequest): boolean;
    /** Resolves when the job finishes (rejects with its error). */
    waitJob(jobId: string): Promise<unknown>;
    cleanup(): Promise<void>;
}

export function nexusFile(fileId: number, overrides: Partial<NexusFile> = {}): NexusFile {
    return {
        fileId,
        name: `File ${fileId}`,
        fileName: `Mod-${fileId}.zip`,
        version: '1.0',
        category: 'main',
        isPrimary: true,
        sizeBytes: 1,
        uploadedAt: new Date(2024, 0, fileId).toISOString(),
        description: '',
        changelogHtml: null,
        ...overrides,
    };
}

export async function createFakeEnv(): Promise<FakeEnv> {
    const dir = await mkdtemp(join(tmpdir(), 'uemh-mods-'));
    const gameRoot = join(dir, 'game');
    const cacheDir = join(dir, 'cache');
    const tempDir = join(dir, 'temp');
    const paths = gamePaths({ root: gameRoot });
    await mkdir(paths.paks, { recursive: true });
    await mkdir(paths.binaries, { recursive: true });
    await writeFile(paths.exe, '');

    const nexusFiles = new Map<number, FakeNexusFile[]>();
    const nexusRequirements = new Map<string, NexusRequirement[]>();
    const downloads: string[] = [];
    const failDownloads = new Set<number>();
    const loaderInstalls: ModloaderKind[] = [];
    const loaderSwitches = { fail: false };
    const nxmTokens: FakeEnv['nxmTokens'] = new Map();
    const nxmBusy = new Set<string>();
    const nexusCollections: FakeEnv['nexusCollections'] = new Map();
    const claim: { take: ((request: NxmRequest) => boolean) | null } = { take: null };
    const done = new Map<string, Promise<unknown>>();
    const env = { nexusState: { hasKey: true, account: { userId: 1, name: 'u', isPremium: true, isSupporter: false, avatarUrl: null }, rateLimits: null } as NexusState };

    const realJobs = createJobsService({ events: { emit: () => undefined }, logger: nullLogger });
    const jobs: JobsService = {
        ...realJobs,
        start(spec, task) {
            const started = realJobs.start(spec, task);
            done.set(started.ref.jobId, started.done);
            return started;
        },
    };

    const resolved: ResolvedGame = {
        id: GAME_ID,
        gameKey: 'palworld',
        name: 'Palworld',
        nexusSlug: 'palworld',
        definition: {
            key: 'palworld',
            name: 'Palworld',
            nexusSlug: 'palworld',
            variants: {},
            description: null,
            source: 'builtin',
            art: { card: null, backgrounds: [] },
            themeVars: null,
        },
        target: { appId: null, projectRoot: 'Pal', exe: 'Palworld' },
        platform: 'steam',
        variant: 'game',
        modloaderSpecs: [],
        paths,
        buildId: null,
    };
    const managed: ManagedGame = {
        id: GAME_ID,
        gameKey: 'palworld',
        platform: 'steam',
        variant: 'game',
        name: 'Palworld',
        nexusSlug: 'palworld',
        custom: false,
        path: gameRoot,
        valid: true,
        modloaders: [],
        installedModCount: 0,
        enabledModCount: 0,
    };

    const findFile = (modId: number, fileId: number): FakeNexusFile => {
        const found = nexusFiles.get(modId)?.find((f) => f.file.fileId === fileId);
        if (!found) throw new AppError('NOT_FOUND', 'no such file');
        return found;
    };
    const mod = (modId: number): NexusMod => ({
        modId,
        gameSlug: 'palworld',
        name: `Nexus Mod ${modId}`,
        summary: 'summary',
        description: null,
        pictureUrl: 'https://example.invalid/p.png',
        thumbnailUrl: null,
        blurredThumbnailUrl: null,
        category: null,
        version: '1.0',
        author: 'a',
        uploaderName: 'a',
        uploaderProfileUrl: null,
        downloads: 0,
        uniqueDownloads: 0,
        endorsements: 0,
        createdAt: null,
        updatedAt: null,
        available: true,
        adult: false,
        url: '',
    });

    const nexus: NexusService = {
        state: () => env.nexusState,
        requirements: async (mods) => new Map(mods.map((m) => [`${m.game}:${m.modId}`, nexusRequirements.get(`${m.game}:${m.modId}`) ?? []])),
        getMod: async (_slug, modId) => mod(modId),
        getFiles: async (_slug, modId) => {
            if (!env.nexusState.hasKey) throw new AppError('NEXUS_NO_KEY', 'no key');
            return (nexusFiles.get(modId) ?? []).map((f) => f.file);
        },
        getDownloadUrl: async (_slug, modId, fileId, nxm) => {
            if (!nxm && !env.nexusState.account?.isPremium) throw new AppError('NEXUS_PREMIUM_REQUIRED', 'premium');
            findFile(modId, fileId);
            return `https://cdn.invalid/${modId}/${fileId}`;
        },
        // Like the real one: a link stays until its download succeeded or it is dismissed, and is not listed while it downloads.
        nxmGrant: (token) => nxmTokens.get(token) ?? null,
        nxmStarted: (token) => void nxmBusy.add(token),
        nxmUsed: (token) => void nxmTokens.delete(token),
        nxmFailed: (token) => void nxmBusy.delete(token),
        pendingNxm: () =>
            [...nxmTokens.entries()]
                .filter(([token]) => !nxmBusy.has(token))
                .map(([token, t]) => ({ token, gameSlug: t.gameSlug, modId: t.modId, fileId: t.fileId, gameId: GAME_ID, modloaderKind: null, receivedAt: '' })),
        dismissNxm: (token) => void nxmTokens.delete(token),
        receiveNxmUrl: () => undefined,
        claimNxmWith: (take) => void (claim.take = take),
        collectionRevision: async (_game, slug, revision) => {
            const found = nexusCollections.get(`${slug}:${revision ?? 'latest'}`);
            if (!found) throw new AppError('NOT_FOUND', 'no such collection');
            return found;
        },
        // Publishing is faked by the tests that publish (they replace these two).
        uploadCollectionBundle: async () => Promise.reject(new Error('not used')),
        createCollectionDraft: async () => Promise.reject(new Error('not used')),
    };

    // The shared fake core, with this environment's game, Nexus and downloads in place of its scripted ones.
    const { core, emitted: events } = createFakeCore(dir, {
        paths: { userData: dir, logFile: join(dir, 'app.log'), stateDir: join(dir, 'state'), tempDir, resourcesDir: dir, gameConfigsDir: join(dir, 'games'), defaultCacheDir: cacheDir },
        settings: { cacheDir },
        services: {
            jobs,
            secrets: { getNexusKey: () => null, setNexusKey: () => undefined },
            games: {
                list: async () => [managed],
                resolve: async (gameId: string) => {
                    if (gameId !== GAME_ID) throw new AppError('GAME_NOT_FOUND', 'unknown game');
                    return resolved;
                },
                findByNexusSlug: async () => summaryOfManaged(managed),
                summaries: async () => [summaryOfManaged(managed)],
                catalog: () => [],
                launch: async () => undefined,
                refresh: async () => undefined,
                configs: { inspectArchive: async () => Promise.reject(new Error('not used')), importArchive: async () => Promise.reject(new Error('not used')) },
            },
            modloader: {
                status: async () => managed.modloaders,
                installWithin: async (_gameId, kind, job) => {
                    job.progress(0.5, `Installing ${kind}`);
                    if (loaderSwitches.fail) throw new AppError('NETWORK', 'loader download failed');
                    loaderInstalls.push(kind);
                    const status = managed.modloaders.find((s) => s.kind === kind);
                    if (status) Object.assign(status, { state: 'installed', installedVersion: 'v-new', installedFrom: 'github' });
                },
            },
            nexus,
            downloads: {
                toFile: async (url: string, destPath: string, options?: { signal?: AbortSignal }) => {
                    const [modId, fileId] = url.split('/').slice(-2).map(Number) as [number, number];
                    if (options?.signal?.aborted) throw new AppError('CANCELLED', 'Cancelled');
                    if (failDownloads.has(modId)) throw new AppError('NETWORK', 'download failed');
                    const { archive } = findFile(modId, fileId);
                    await mkdir(dirname(destPath), { recursive: true });
                    await writeFile(destPath, archive);
                    downloads.push(`${modId}-${fileId}`);
                    return { sizeBytes: archive.length };
                },
                text: async () => '',
            },
            archives: createArchiveService({ logger: nullLogger }),
            mods: undefined,
        },
    });

    const fake: FakeEnv = {
        game: resolved,
        core,
        dir,
        gameRoot,
        paths,
        cacheDir,
        tempDir,
        events,
        nexusFiles,
        nexusRequirements,
        get nexusState() {
            return env.nexusState;
        },
        set nexusState(value: NexusState) {
            env.nexusState = value;
        },
        downloads,
        failDownloads,
        modloaders: managed.modloaders,
        loaderInstalls,
        get failLoaderInstall() {
            return loaderSwitches.fail;
        },
        set failLoaderInstall(value: boolean) {
            loaderSwitches.fail = value;
        },
        nxmTokens,
        nexusCollections,
        receiveNxm: (request) => claim.take?.(request) ?? false,
        waitJob: (jobId) => done.get(jobId) ?? Promise.reject(new Error(`unknown job ${jobId}`)),
        cleanup: () => rm(dir, { recursive: true, force: true }),
    };
    return fake;
}

/** Copies a file into place (helper for tests that pre-populate a cache or game folder). */
export async function placeFile(path: string, content: string | Buffer): Promise<void> {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
}
