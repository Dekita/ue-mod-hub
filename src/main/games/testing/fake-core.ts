/** Test-only Core with in-memory/fake services, rooted in a temp folder. Never imported by app code. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { AppEvents, EventName } from '@shared/contract';
import { AppError } from '@shared/errors';
import type { Settings } from '@shared/types';
import type { Core, ModsService } from '../../core';
import { createJobsService } from '../../base/jobs';
import { nullLogger } from '../../base/logger';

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

export function createFakeCore(base: string): FakeCore {
    const emitted: FakeCore['emitted'] = [];
    const events = {
        emit<E extends EventName>(event: E, payload: AppEvents[E]) {
            emitted.push({ event, payload });
        },
    };
    const settings: Settings = {
        locale: 'en',
        appearance: { theme: 'default', background: null, backgroundOpacity: 0.5, textFont: 'lexend', headingFont: 'lexend-zetta', textSize: 'md' },
        startup: { launchAtLogin: false, startMinimized: false, minimizeToTray: false },
        integrations: { nxmLinks: false, discordRpc: false },
        updates: { auto: false },
        devtools: false,
        onboarded: false,
        cacheDir: join(base, 'cache'),
        activeGameId: null,
    };
    const remote = new Map<string, string>();
    const downloadedUrls: string[] = [];
    const archives = new Map<string, Record<string, string>>();
    const mods = { enabled: new Set<string>(), calls: [] as string[], failEnable: false };

    const modsService: Partial<ModsService> = {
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
            if (mods.failEnable) throw new AppError('IO', 'enable failed');
            for (const key of keys) mods.enabled.add(key);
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
        },
        logger: nullLogger,
        events,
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
            isSupported: () => true,
            list: async () => [],
            async extract(archivePath: string, destDir: string) {
                const files = archives.get(archivePath);
                if (!files) throw new AppError('ARCHIVE_INVALID', 'not an archive');
                await mkdir(destDir, { recursive: true });
                writeTree(destDir, files);
            },
        },
    } as unknown as Core;
    core.jobs = createJobsService({ events, logger: nullLogger });
    return { core, emitted, settings, remote, downloadedUrls, archives, mods };
}
