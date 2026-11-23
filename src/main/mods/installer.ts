/**
 * Install / uninstall / enable / disable on one game, as transactions over the manifest.
 * Callers hold the game's lock. The manifest is written last on install and after every
 * removal step, so it always describes what is on disk.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, rmdir, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { AppError } from '@shared/errors';
import type { ArchiveEntry, InstallTarget } from '@shared/types';
import type { ArchiveService } from '../core';
import { normalizeEntries } from '../archive/entry-path';
import type { RawEntry } from '../archive/entry-path';
import { toSlash } from './fsutil';
import { readManifest, writeManifest } from './manifest';
import type { Manifest, ModRecord } from './manifest';
import { hasLogicModMarker } from './marker';
import { BACKUP_DIR, assertNoConflicts, placeFiles, removeFiles } from './placement';
import type { GameContext } from './placement';
import { planInstall } from './rules';
import type { InstallPlan } from './rules';

export interface InstallerDeps {
    archives: ArchiveService;
    /** Scratch folder for staging extractions. */
    tempDir: string;
}

export interface StepProgress {
    signal?: AbortSignal;
    /** fraction 0..1 of the install step, with a short label. */
    onProgress?: (fraction: number, detail: string) => void;
    log?: (text: string) => void;
}

/** What gets recorded about a mod besides its files. */
export type ModMetadata = Pick<ModRecord, 'key' | 'source' | 'name' | 'version' | 'nexus' | 'archive' | 'pictureUrl' | 'summary'> & {
    /** Target the user asked for; 'auto' is re-resolved from the archive on every install. */
    requestedTarget: InstallTarget;
};

export interface StagedArchive {
    dir: string;
    entries: ArchiveEntry[];
    cleanup(): Promise<void>;
}

async function walk(root: string): Promise<RawEntry[]> {
    const out: RawEntry[] = [];
    const pending = [root];
    while (pending.length > 0) {
        const dir = pending.pop() as string;
        for (const name of await readdir(dir)) {
            const full = join(dir, name);
            const info = await stat(full);
            const rel = toSlash(relative(root, full));
            if (info.isDirectory()) {
                out.push({ path: `${rel}/`, isDirectory: true, sizeBytes: 0 });
                pending.push(full);
            } else {
                out.push({ path: rel, isDirectory: false, sizeBytes: info.size });
            }
        }
    }
    return out;
}

/** Extracts an archive into a fresh staging folder and lists what came out. */
export async function stageArchive(deps: InstallerDeps, archivePath: string, progress: StepProgress = {}): Promise<StagedArchive> {
    await mkdir(deps.tempDir, { recursive: true });
    const dir = await mkdtemp(join(deps.tempDir, 'stage-'));
    const cleanup = (): Promise<void> => rm(dir, { recursive: true, force: true }).catch(() => undefined);
    try {
        await deps.archives.extract(archivePath, dir, {
            signal: progress.signal,
            onProgress: (fraction) => progress.onProgress?.(fraction, 'Extracting'),
        });
        return { dir, entries: normalizeEntries(await walk(dir)), cleanup };
    } catch (error) {
        await cleanup();
        throw error;
    }
}

export async function planStaged(staged: StagedArchive, ctx: GameContext, target: InstallTarget, modName: string, signal?: AbortSignal): Promise<InstallPlan> {
    let logicModMarker = false;
    if (target === 'auto') {
        const paks = staged.entries.filter((e) => !e.isDirectory && /\.(pak|utoc)$/i.test(e.path)).map((e) => join(staged.dir, ...e.path.split('/')));
        logicModMarker = await hasLogicModMarker(paks, signal);
    }
    return planInstall({ entries: staged.entries, layout: ctx.layout, target, modName, hints: { logicModMarker } });
}

export async function loadManifest(ctx: GameContext): Promise<Manifest> {
    return readManifest(ctx.root, ctx.layout, ctx.logger);
}

function upsert(manifest: Manifest, record: ModRecord): Manifest {
    const mods = manifest.mods.filter((m) => m.key !== record.key);
    return { ...manifest, mods: [...mods, record] };
}

function without(manifest: Manifest, key: string): Manifest {
    return { ...manifest, mods: manifest.mods.filter((m) => m.key !== key) };
}

const stashName = (): string => `.stash-${randomBytes(6).toString('hex')}`;

async function discardStash(ctx: GameContext, stashDir: string): Promise<void> {
    await rm(stashDir, { recursive: true, force: true }).catch(() => undefined);
    await rmdir(join(ctx.root, BACKUP_DIR)).catch(() => undefined);
}

/**
 * Installs (or re-installs / replaces) a mod from a staged archive. An existing enabled install
 * with the same key is moved aside first and put back if anything fails.
 */
export async function installStaged(
    ctx: GameContext,
    staged: StagedArchive,
    meta: ModMetadata,
    progress: StepProgress = {},
): Promise<ModRecord> {
    const plan = await planStaged(staged, ctx, meta.requestedTarget, meta.name, progress.signal);
    if (plan.files.length === 0) {
        throw new AppError('ARCHIVE_INVALID', 'The archive does not contain any files this app knows how to install. Try choosing the install location manually.');
    }
    for (const skipped of plan.skipped) progress.log?.(`Skipped ${skipped.path}: ${skipped.reason}`);

    let manifest = await loadManifest(ctx);
    assertNoConflicts(manifest.mods, plan.files.map((f) => f.dest), meta.key);
    const previous = manifest.mods.find((m) => m.key === meta.key && m.enabled) ?? null;

    let stashDir: string | null = null;
    let stashed: ModRecord | null = null;
    if (previous) {
        stashDir = join(ctx.root, BACKUP_DIR, stashName());
        const removal = await removeFiles(ctx, previous, stashDir);
        stashed = { ...previous, files: removal.stashed, backups: [] };
        if (removal.remainingFiles.length > 0 || removal.remainingBackups.length > 0) {
            await restorePrevious(ctx, manifest, stashed, stashDir, removal.remainingFiles, removal.remainingBackups);
            throw new AppError('IO', `Could not remove the installed version of "${previous.name}" (files may be in use by the game).`);
        }
    }

    try {
        const placement = await placeFiles(
            ctx,
            meta.key,
            staged.dir,
            plan.files.map((f) => ({ src: f.archivePath, dest: f.dest })),
            { signal: progress.signal, onProgress: (fraction) => progress.onProgress?.(fraction, 'Copying files') },
        );
        const record: ModRecord = {
            key: meta.key,
            source: meta.source,
            name: meta.name.slice(0, 200),
            version: meta.version.slice(0, 100),
            enabled: true,
            target: plan.target,
            requestedTarget: meta.requestedTarget,
            nexus: meta.nexus,
            archive: meta.archive,
            installedAt: new Date().toISOString(),
            pictureUrl: meta.pictureUrl && meta.pictureUrl.length <= 2048 && meta.pictureUrl.startsWith('https://') ? meta.pictureUrl : null,
            summary: meta.summary?.slice(0, 4000) ?? null,
            files: placement.files,
            backups: placement.backups,
        };
        try {
            manifest = upsert(manifest, record);
            await writeManifest(ctx.root, manifest);
        } catch (error) {
            await placement.rollback();
            throw new AppError('IO', 'Could not save the mod list for this game', { cause: error });
        }
        if (stashDir) await discardStash(ctx, stashDir);
        return record;
    } catch (error) {
        if (stashed && stashDir) await restorePrevious(ctx, manifest, stashed, stashDir, [], []);
        throw error;
    }
}

/** Puts a stashed previous install back and records where everything ended up. */
async function restorePrevious(
    ctx: GameContext,
    manifest: Manifest,
    stashed: ModRecord,
    stashDir: string,
    extraFiles: ModRecord['files'],
    extraBackups: ModRecord['backups'],
): Promise<void> {
    let record: ModRecord = { ...stashed, files: [...extraFiles], backups: [...extraBackups] };
    try {
        const placement = await placeFiles(
            ctx,
            stashed.key,
            stashDir,
            stashed.files.map((f) => ({ src: f.path, dest: f.path })),
        );
        record = { ...record, files: [...placement.files, ...extraFiles], backups: [...placement.backups, ...extraBackups] };
        await discardStash(ctx, stashDir);
    } catch (error) {
        // Leave the stash in place so nothing is lost; the record then lists what is actually installed.
        ctx.logger.error(`could not restore previous install of ${stashed.key}; files kept in ${stashDir}`, error);
    }
    await writeManifest(ctx.root, upsert(manifest, record)).catch((error: unknown) => ctx.logger.error('could not save manifest', error));
}

/**
 * Removes the mod's files. When everything is gone the record is dropped (`uninstall`) or kept
 * disabled; otherwise the record is narrowed to what is still on disk and IO is thrown.
 */
export async function removeMod(ctx: GameContext, key: string, mode: 'uninstall' | 'disable'): Promise<void> {
    const manifest = await loadManifest(ctx);
    const record = manifest.mods.find((m) => m.key === key);
    if (!record) throw new AppError('MOD_NOT_FOUND', 'That mod is not installed');
    if (!record.enabled) {
        if (mode === 'uninstall') await writeManifest(ctx.root, without(manifest, key));
        return;
    }
    const removal = await removeFiles(ctx, record);
    if (removal.remainingFiles.length > 0 || removal.remainingBackups.length > 0) {
        await writeManifest(ctx.root, upsert(manifest, { ...record, files: removal.remainingFiles, backups: removal.remainingBackups }));
        throw new AppError('IO', `Some files of "${record.name}" could not be removed. Close the game and try again.`);
    }
    const next = mode === 'uninstall' ? without(manifest, key) : upsert(manifest, { ...record, enabled: false, backups: [] });
    await writeManifest(ctx.root, next);
}
