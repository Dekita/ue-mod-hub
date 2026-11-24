import { lstat, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { AppError } from '@shared/errors';
import type { ModloaderSpec } from '@shared/types';
import type { Core, JobContext, ResolvedGame } from '../core';
import type { LoaderDriver } from './drivers';
import { Placement, relativeDirsOf, removeEmptyDirs, removeFiles } from './place';
import { BACKUP_DIR, emptyRecord, isInside, readLegacyRecord, readRecord, toRelative, writeRecord } from './record';
import type { LegacyRecord } from './record';
import { requireHttps, resolveSource } from './source';
import type { NxmGrant } from './source';
import { forgetLegacyRecord } from './uninstall';

const PATCH_MAX_BYTES = 10 * 1024 * 1024;

async function fileExists(path: string): Promise<boolean> {
    try {
        return (await stat(path)).isFile();
    } catch {
        return false;
    }
}

async function applyPatches(core: Core, game: ResolvedGame, spec: ModloaderSpec, placement: Placement, stagingDir: string, label: string, ctx: JobContext): Promise<void> {
    let index = 0;
    for (const [relativePath, url] of Object.entries(spec.patches)) {
        ctx.throwIfCancelled();
        const parsed = requireHttps(url, `A ${label} patch`);
        const dest = resolve(game.paths.root, relativePath);
        if (!isInside(game.paths.root, dest)) throw new AppError('ARCHIVE_UNSAFE', `Patch target is outside the game folder: ${relativePath}`);
        const temp = join(stagingDir, 'patches', String(index++));
        ctx.log(`Patching ${relativePath}`);
        await core.downloads.toFile(parsed.toString(), temp, { signal: ctx.signal, maxBytes: PATCH_MAX_BYTES });
        await placement.placeFile(temp, dest);
    }
}

/** Files and folders of the previous app's UE4SS record (palhub.config.json), relative to the root. */
async function legacyPlaced(root: string, legacy: LegacyRecord): Promise<{ files: string[]; dirs: string[] }> {
    const files: string[] = [];
    const dirs: string[] = [];
    for (const entry of legacy.entries) {
        try {
            ((await lstat(entry)).isDirectory() ? dirs : files).push(toRelative(root, entry));
        } catch {
            // already gone
        }
    }
    return { files, dirs };
}

export interface InstallOptions {
    /** A "Mod manager download" link for one of the spec's Nexus sources. */
    nxm?: NxmGrant | null;
    /** The loader's files are there but were not installed by the app. */
    external?: boolean;
}

/**
 * Finds the release (first usable source), downloads it (or reuses the cached archive under
 * `<cacheDir>/modloader/<kind>/`), extracts into a staging dir and lets the driver copy it into the game,
 * then applies patches and records the placed files. Over a previous app install, files the new version
 * no longer has are removed afterwards (never the driver's protected paths), so a failure at any step
 * rolls back to the previous install exactly.
 */
export async function installLoader(core: Core, game: ResolvedGame, spec: ModloaderSpec, driver: LoaderDriver, ctx: JobContext, options: InstallOptions = {}): Promise<void> {
    const root = game.paths.root;
    const label = driver.label;
    ctx.progress(null, `Finding the ${label} download`);
    const source = await resolveSource(spec, core, { signal: ctx.signal, nxm: options.nxm ?? null, log: (text, level) => ctx.log(text, level) });
    ctx.log(`${label} ${source.version} (from ${source.from})`);

    const archive = join(core.settings.get().cacheDir, 'modloader', spec.kind, source.fileName);
    if (await fileExists(archive)) {
        ctx.log(`Using cached ${source.fileName}`);
    } else {
        const nexus = source.nexus;
        const url = source.url ?? (nexus ? await core.nexus.getDownloadUrl(nexus.game, nexus.modId, nexus.fileId, nexus.nxm) : null);
        if (!url) throw new AppError('INTERNAL', `No download link for ${label}`);
        ctx.log(source.from === 'nexus' ? `Downloading ${source.fileName} from Nexus Mods` : `Downloading ${url}`);
        await core.downloads.toFile(url, archive, {
            signal: ctx.signal,
            onProgress: ({ receivedBytes, totalBytes }) => {
                const mb = (n: number) => (n / 1_048_576).toFixed(1);
                ctx.progress(totalBytes ? (receivedBytes / totalBytes) * 0.6 : null, `Downloading ${mb(receivedBytes)}${totalBytes ? ` / ${mb(totalBytes)}` : ''} MB`);
            },
        });
    }
    ctx.throwIfCancelled();

    const before = (await readRecord(root)) ?? emptyRecord();
    const previous = before.loaders[spec.kind] ?? null;
    const legacy = spec.kind === 'ue4ss' && !previous ? await readLegacyRecord(root) : null;
    const previousPlaced = previous ?? (legacy ? await legacyPlaced(root, legacy) : { files: [], dirs: [] });
    const previousFiles = new Set(previousPlaced.files);

    const stagingDir = join(core.paths.tempDir, `modloader-${ctx.jobId}`);
    const extractDir = join(stagingDir, 'extract');
    const placement = new Placement(root, join(stagingDir, 'backup'), join(root, BACKUP_DIR, spec.kind));
    try {
        await rm(stagingDir, { recursive: true, force: true });
        ctx.progress(0.6, 'Extracting');
        try {
            await core.archives.extract(archive, extractDir, { signal: ctx.signal, onProgress: (f) => ctx.progress(0.6 + f * 0.15, 'Extracting') });
        } catch (error) {
            // A damaged cached download would fail every retry; drop it so the next attempt downloads again.
            if (AppError.from(error).code === 'ARCHIVE_INVALID') await rm(archive, { force: true });
            throw error;
        }
        ctx.throwIfCancelled();

        if (options.external) ctx.log(`${label} files not installed by the app were found; they will be overwritten`, 'warn');
        if (previous || legacy) ctx.log(`Replacing the previous ${label} install`);
        ctx.progress(0.8, 'Copying files');
        const placeContext = { game, spec, job: ctx, placement, extractDir, previousFiles };
        await driver.place(placeContext);

        ctx.progress(0.9, 'Applying settings');
        await applyPatches(core, game, spec, placement, stagingDir, label, ctx);
        await driver.finish?.(placeContext);
        ctx.throwIfCancelled();

        // Files of the previous version that the new one does not have.
        const placed = placement.result();
        const placedKeys = new Set(placed.files.map((f) => f.toLowerCase()));
        const stale = [...previousFiles].filter((file) => !placedKeys.has(file.toLowerCase()) && !driver.isProtected(game, file));
        const { failed } = await removeFiles(root, stale);
        if (failed.length > 0) {
            ctx.log(`${failed.length} file(s) of the previous version could not be removed (is the game running?); uninstalling ${label} removes them later`, 'warn');
        }
        const oldDirs = legacy ? [...previousPlaced.dirs, ...relativeDirsOf(root, stale)] : previousPlaced.dirs;
        await removeEmptyDirs(root, oldDirs);
        const stillThere = await Promise.all(
            previousPlaced.dirs.map(async (dir) => ((await stat(join(root, dir)).catch(() => null))?.isDirectory() ? dir : null)),
        );

        const record = (await readRecord(root)) ?? emptyRecord();
        const union = (...lists: string[][]) => [...new Set(lists.flat())].sort();
        record.loaders[spec.kind] = {
            files: union(placed.files, failed),
            dirs: union(placed.dirs, stillThere.filter((d): d is string => d !== null)),
            installedVersion: source.version,
            installedFrom: source.from,
            installedAt: new Date().toISOString(),
            backups: [...(previous?.backups ?? []), ...placement.keptBackups()],
        };
        await writeRecord(root, record);
        if (legacy) await forgetLegacyRecord(root).catch((error: unknown) => ctx.log(`Could not update palhub.config.json: ${AppError.from(error).message}`, 'warn'));
        ctx.progress(1, 'Installed');
        ctx.log(`${label} installed`);
    } catch (error) {
        ctx.log('Install failed; restoring the files that were there before', 'warn');
        await placement.rollback();
        throw error;
    } finally {
        await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);
    }
}
