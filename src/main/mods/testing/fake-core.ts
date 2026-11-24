/** A Core for tests: real jobs/archives, fake games/nexus/downloads, everything inside one temp dir. */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { AppError } from '@shared/errors';
import type { AppEvents, EventName } from '@shared/contract';
import type { ManagedGame, NexusFile, NexusMod, NexusState, Settings } from '@shared/types';
import type { Core, GamePaths, JobsService, NexusService, ResolvedGame } from '../../core';
import { createArchiveService } from '../../archive';
import { createJobsService } from '../../base/jobs';
import { nullLogger } from '../../base/logger';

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
    cacheDir: string;
    tempDir: string;
    events: { event: EventName; payload: unknown }[];
    /** Nexus files by modId. */
    nexusFiles: Map<number, FakeNexusFile[]>;
    nexusState: NexusState;
    downloads: string[];
    failDownloads: Set<number>;
    nxmTokens: Map<string, { gameSlug: string; modId: number; fileId: number; key: string; expires: number }>;
    serverEntries: { title: string; gameKey: string; entries: { modId: number; fileId: number }[] };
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

function gamePaths(root: string, nestedUe4ss = false): GamePaths {
    const project = join(root, 'Pal');
    const binaries = join(project, 'Binaries', 'Win64');
    const content = join(project, 'Content');
    const paks = join(content, 'Paks');
    const ue4ssRoot = nestedUe4ss ? join(binaries, 'ue4ss') : binaries;
    return {
        root,
        exe: join(root, 'Palworld.exe'),
        project,
        binaries,
        content,
        paks,
        pakMods: join(paks, '~mods'),
        logicMods: join(paks, 'LogicMods'),
        movies: join(content, 'Movies'),
        splash: join(content, 'Splash'),
        ue4ssRoot,
        ue4ssMods: join(ue4ssRoot, 'Mods'),
        dnaRoot: join(project, 'DNA'),
        dnaMods: join(project, 'DNA', 'Mods'),
        dnaPatches: join(project, 'DNA', 'Patches'),
    };
}

export async function createFakeEnv(): Promise<FakeEnv> {
    const dir = await mkdtemp(join(tmpdir(), 'uemh-mods-'));
    const gameRoot = join(dir, 'game');
    const cacheDir = join(dir, 'cache');
    const tempDir = join(dir, 'temp');
    const paths = gamePaths(gameRoot);
    await mkdir(paths.paks, { recursive: true });
    await mkdir(paths.binaries, { recursive: true });
    await writeFile(paths.exe, '');

    const events: FakeEnv['events'] = [];
    const nexusFiles = new Map<number, FakeNexusFile[]>();
    const downloads: string[] = [];
    const failDownloads = new Set<number>();
    const nxmTokens: FakeEnv['nxmTokens'] = new Map();
    const done = new Map<string, Promise<unknown>>();
    const env = { nexusState: { hasKey: true, account: { userId: 1, name: 'u', isPremium: true, isSupporter: false, avatarUrl: null }, rateLimits: null } as NexusState };

    const bus = {
        emit<E extends EventName>(event: E, payload: AppEvents[E]): void {
            events.push({ event, payload });
        },
    };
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
            defaultThemeId: null,
            themeVars: null,
        },
        target: { appId: null, projectRoot: 'Pal', exe: 'Palworld' },
        platform: 'steam',
        variant: 'game',
        modloaderSpecs: [],
        paths,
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
        takeNxmToken: (token) => {
            const value = nxmTokens.get(token) ?? null;
            nxmTokens.delete(token);
            return value;
        },
        pendingNxm: () => [],
        dismissNxm: () => undefined,
        receiveNxmUrl: () => undefined,
    };

    const settings = { cacheDir } as Settings;
    const core = {
        paths: { userData: dir, logFile: join(dir, 'app.log'), stateDir: join(dir, 'state'), tempDir, resourcesDir: dir, gameConfigsDir: join(dir, 'games'), defaultCacheDir: cacheDir },
        logger: nullLogger,
        events: bus,
        jobs,
        settings: { get: () => settings, update: () => settings, setCacheDir: () => settings, setActiveGame: () => settings, onChange: () => () => undefined },
        secrets: { getNexusKey: () => null, setNexusKey: () => undefined, getServerPassword: () => null, setServerPassword: () => undefined },
        games: {
            list: async () => [managed],
            resolve: async (gameId: string) => {
                if (gameId !== GAME_ID) throw new AppError('GAME_NOT_FOUND', 'unknown game');
                return resolved;
            },
            findByNexusSlug: async () => managed,
            catalog: () => [],
            launch: async () => undefined,
            refresh: async () => undefined,
        },
        modloader: { status: async () => managed.modloaders },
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
        servers: { modEntries: async () => fake.serverEntries },
    } as unknown as Core;

    const fake: FakeEnv = {
        core,
        dir,
        gameRoot,
        paths,
        cacheDir,
        tempDir,
        events,
        nexusFiles,
        get nexusState() {
            return env.nexusState;
        },
        set nexusState(value: NexusState) {
            env.nexusState = value;
        },
        downloads,
        failDownloads,
        nxmTokens,
        serverEntries: { title: 'Server', gameKey: 'palworld', entries: [] },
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
