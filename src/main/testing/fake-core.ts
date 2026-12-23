/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/testing/fake-core.ts
* 
* Test-only fake Core with in-memory services plus temp folder helpers.
* 
* Test-only Core with in-memory/fake services, rooted in a temp folder. Never imported by app code.
* 
*/
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { AppEvents, EventName } from '@shared/contract';
import { AppError } from '@shared/errors';
import type { Settings } from '@shared/types';
import type { CachedFile, Core, LoaderArchiveQuery, ModsService } from '../core';
import { createJobsService } from '../base/jobs';
import { KeyedMutex } from '../base/mutex';
import { nullLogger } from '../base/logger';

export function makeTempDir(prefix: string): { dir: string; cleanup: () => void } {
    const dir = mkdtempSync(join(tmpdir(), `umh-${prefix}-`));
    return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** Creates files (relative path → content) under `root`. */
export function writeTree(root: string, files: Record<string, string>): void {
    for (const [rel, content] of Object.entries(files)) {
        const target = join(root, rel);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, content);
    }
}

export interface FakeCore {
    core: Core;
    emitted: { event: EventName; payload: unknown }[];
    settings: Settings;
    /** url → content served by downloads.toFile/text. */
    remote: Map<string, string>;
    downloadedUrls: string[];
    /** archive path (exact) → files it extracts to (relative → content). Unknown archives throw ARCHIVE_INVALID. */
    archives: Map<string, Record<string, string>>;
    mods: { enabled: Set<string>; calls: string[]; failEnable: boolean };
}

/** What a test replaces in the fake core: single paths or settings, and whole services. */
export interface FakeCoreOverrides {
    paths?: Partial<Core['paths']>;
    settings?: Partial<Settings>;
    /** Services used as given (a key set to undefined leaves that service out). */
    services?: Partial<Omit<Core, 'paths' | 'logger' | 'events'>>;
}

/**
 * The one fake `Core` of the main-process tests: real jobs and locks, recorded events, settings
 * that can be changed in place, and scripted downloads, archives and mods. A test (or a richer
 * environment built on it, see mods/testing/fake-env.ts) replaces what it needs through `overrides`.
 */
export function createFakeCore(base: string, overrides: FakeCoreOverrides = {}): FakeCore {
    const emitted: FakeCore['emitted'] = [];
    const events = {
        emit<E extends EventName>(event: E, payload: AppEvents[E]) {
            emitted.push({ event, payload });
        },
    };
    const settings: Settings = {
        locale: 'en',
        appearance: { theme: 'default', background: null, backgroundOpacity: 0.5, textFont: 'lexend', headingFont: 'same', textSize: 'md' },
        startup: { launchAtLogin: false, startMinimized: false, minimizeToTray: false },
        integrations: { nxmLinks: false, discordRpc: false, userCount: false },
        updates: { auto: false, checkGames: false },
        network: { proxy: 'system', proxyUrl: '' },
        installs: { skipManaged: true },
        devtools: false,
        onboarded: false,
        cacheDir: join(base, 'cache'),
        activeGameId: null,
        ...overrides.settings,
    };
    const remote = new Map<string, string>();
    const downloadedUrls: string[] = [];
    const archives = new Map<string, Record<string, string>>();
    const mods = { enabled: new Set<string>(), calls: [] as string[], failEnable: false };

    // Loader downloads, matched on every detail like the real cache. Kept at <cache>/modloader/<kind>/<file>
    // so the loader tests can place their fake archives there (the real per-game naming is tested with the cache).
    const loaderFiles = new Map<string, CachedFile>();
    const loaderKey = (q: LoaderArchiveQuery): string => JSON.stringify([q.gameKey, q.loader, q.part, q.version, q.source]);
    const modsService: Partial<ModsService> = {
        loaderArchives: {
            find: async (q) => {
                const file = loaderFiles.get(loaderKey(q));
                return file && existsSync(file.absPath) ? file : null;
            },
            target: (q, fileName) => ({ ref: `modloader/${q.loader}/${fileName}`, fileName, absPath: join(settings.cacheDir, 'modloader', q.loader, fileName) }),
            register: async (q, file) => void loaderFiles.set(loaderKey(q), file),
        },
        async counts() {
            return { installed: mods.enabled.size, enabled: mods.enabled.size };
        },
        async disableAll(gameId) {
            mods.calls.push(`disableAll:${gameId}`);
            const keys = [...mods.enabled];
            mods.enabled.clear();
            return keys;
        },
        async enable(gameId, keys) {
            mods.calls.push(`enable:${gameId}:${keys.join(',')}`);
            if (mods.failEnable) return { failed: [...keys] };
            for (const key of keys) mods.enabled.add(key);
            return { failed: [] };
        },
    };

    const core = {
        paths: {
            userData: join(base, 'userData'),
            logFile: join(base, 'userData', 'app.log'),
            stateDir: join(base, 'userData', 'state'),
            tempDir: join(base, 'userData', 'temp'),
            resourcesDir: join(base, 'resources'),
            gameConfigsDir: join(base, 'userData', 'games'),
            defaultCacheDir: join(base, 'cache'),
            ...overrides.paths,
        },
        logger: nullLogger,
        events,
        gameLocks: new KeyedMutex(),
        settings: {
            get: () => settings,
            update: () => settings,
            setCacheDir: () => settings,
            setActiveGame(gameId: string | null) {
                settings.activeGameId = gameId;
                return settings;
            },
            onChange: () => () => undefined,
        },
        mods: modsService,
        downloads: {
            async toFile(url: string, destPath: string, options?: { signal?: AbortSignal }) {
                if (options?.signal?.aborted) throw new AppError('CANCELLED', 'Cancelled');
                const content = remote.get(url);
                if (content === undefined) throw new AppError('NETWORK', `404 ${url}`);
                downloadedUrls.push(url);
                await mkdir(dirname(destPath), { recursive: true });
                await writeFile(destPath, content);
                return { sizeBytes: content.length };
            },
            async text(url: string) {
                const content = remote.get(url);
                if (content === undefined) throw new AppError('NETWORK', `404 ${url}`);
                return content;
            },
        },
        archives: {
            isSupported: (path: string) => /\.(zip|7z|rar)$/i.test(path),
            list: async (archivePath: string) => Object.entries(archives.get(archivePath) ?? {}).map(([path, content]) => ({ path, isDirectory: false, sizeBytes: content.length })),
            async extract(archivePath: string, destDir: string) {
                const files = archives.get(archivePath);
                if (!files) throw new AppError('ARCHIVE_INVALID', 'not an archive');
                await mkdir(destDir, { recursive: true });
                writeTree(destDir, files);
            },
        },
    } as unknown as Core;
    core.jobs = createJobsService({ events, logger: nullLogger });
    Object.assign(core, overrides.services);
    return { core, emitted, settings, remote, downloadedUrls, archives, mods };
}
