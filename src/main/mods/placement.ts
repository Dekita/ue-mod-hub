/**
 * Moving mod files into and out of a game folder. Every write is re-checked to stay inside the
 * game root; overwritten originals are backed up and restored; failures roll back.
 */
import { mkdir, rmdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { AppError } from '@shared/errors';
import type { Logger } from '../core';
import type { BackupRecord, FileRecord, ModRecord } from './manifest';
import { assertRealInside, hashFile, isInside, lstatOrNull, mkdirTracked, moveFile, pruneEmptyDirs, resolveInside, unlinkIfExists } from './fsutil';
import type { InstallLayout } from './rules';

/** Folder (relative to the game root) that holds originals replaced by mods. */
export const BACKUP_DIR = 'uemodhub-backups';

export interface GameContext {
    gameId: string;
    /** Absolute install dir. */
    root: string;
    layout: InstallLayout;
    /** Lower-cased absolute folders that are never removed when pruning (root, target folders…). */
    protectedDirs: ReadonlySet<string>;
    logger: Logger;
}

export interface FileMove {
    /** Path relative to the source folder, forward slashes. */
    src: string;
    /** Path relative to the game root, forward slashes. */
    dest: string;
}

export interface Placement {
    files: FileRecord[];
    backups: BackupRecord[];
    /** Undoes everything this placement did (best effort, never throws). */
    rollback(): Promise<void>;
}

const keyFolder = (key: string): string => key.replace(':', '-');
const absFrom = (dir: string, rel: string): string => join(dir, ...rel.split('/'));

async function uniqueBackupPath(ctx: GameContext, key: string, dest: string): Promise<string> {
    const base = `${BACKUP_DIR}/${keyFolder(key)}/${dest}`;
    for (let n = 0; ; n++) {
        const candidate = n === 0 ? base : `${base}.${n}`;
        if (!(await lstatOrNull(resolveInside(ctx.root, candidate)))) return candidate;
    }
}

/**
 * Moves files from `sourceDir` to their destinations, backing up anything already there.
 * On error everything done so far is undone before the error is rethrown.
 */
export async function placeFiles(
    ctx: GameContext,
    key: string,
    sourceDir: string,
    moves: readonly FileMove[],
    options: { signal?: AbortSignal; onProgress?: (fraction: number) => void } = {},
): Promise<Placement> {
    const placed: string[] = [];
    const backups: (BackupRecord & { abs: string; backupAbs: string })[] = [];
    const createdDirs: string[] = [];
    const files: FileRecord[] = [];

    const rollback = async (): Promise<void> => {
        for (const abs of placed.reverse()) {
            await unlinkIfExists(abs).catch((error: unknown) => ctx.logger.warn(`rollback: could not remove ${abs}`, error));
        }
        for (const backup of backups.reverse()) {
            await moveFile(backup.backupAbs, backup.abs).catch((error: unknown) => ctx.logger.warn(`rollback: could not restore ${backup.path}`, error));
        }
        for (const dir of createdDirs.reverse()) await rmdir(dir).catch(() => undefined);
    };

    try {
        for (const [index, move] of moves.entries()) {
            if (options.signal?.aborted) throw new AppError('CANCELLED', 'Cancelled');
            const abs = resolveInside(ctx.root, move.dest);
            createdDirs.push(...(await mkdirTracked(dirname(abs))));
            await assertRealInside(ctx.root, dirname(abs));

            const existing = await lstatOrNull(abs);
            if (existing) {
                if (!existing.isFile()) throw new AppError('FILE_CONFLICT', `Something other than a file is in the way: ${move.dest}`);
                const backupPath = await uniqueBackupPath(ctx, key, move.dest);
                const backupAbs = resolveInside(ctx.root, backupPath);
                createdDirs.push(...(await mkdirTracked(dirname(backupAbs))));
                await moveFile(abs, backupAbs);
                backups.push({ path: move.dest, backupPath, abs, backupAbs });
            }

            const src = absFrom(sourceDir, move.src);
            const { size, sha1 } = await hashFile(src, options.signal);
            await moveFile(src, abs);
            placed.push(abs);
            files.push({ path: move.dest, size, sha1 });
            options.onProgress?.((index + 1) / moves.length);
        }
    } catch (error) {
        await rollback();
        throw error instanceof AppError ? error : new AppError('IO', `Could not install the mod files: ${(error as Error).message}`, { cause: error });
    }
    return { files, backups: backups.map(({ path, backupPath }) => ({ path, backupPath })), rollback };
}

export interface Removal {
    /** Files that are still on disk because they could not be removed. */
    remainingFiles: FileRecord[];
    /** Backups that could not be put back. */
    remainingBackups: BackupRecord[];
    /** Files moved into the stash dir (when one was given), relative paths unchanged. */
    stashed: FileRecord[];
}

/**
 * Removes a mod's files (or moves them into `stashDir`), tolerating files the user already
 * deleted, restores backed-up originals and prunes folders that became empty.
 */
export async function removeFiles(ctx: GameContext, record: ModRecord, stashDir?: string): Promise<Removal> {
    const remainingFiles: FileRecord[] = [];
    const remainingBackups: BackupRecord[] = [];
    const stashed: FileRecord[] = [];
    const touchedDirs: string[] = [];

    for (const file of record.files) {
        const abs = resolveInside(ctx.root, file.path);
        const info = await lstatOrNull(abs).catch(() => null);
        // Already deleted by the user: nothing to remove, but its folder may now be empty.
        touchedDirs.push(dirname(abs));
        if (!info?.isFile()) continue;
        try {
            if (stashDir) {
                const target = absFrom(stashDir, file.path);
                await mkdir(dirname(target), { recursive: true });
                await moveFile(abs, target);
                stashed.push(file);
            } else {
                await unlinkIfExists(abs);
            }
        } catch (error) {
            ctx.logger.warn(`could not remove ${file.path}`, error);
            remainingFiles.push(file);
        }
    }

    for (const backup of record.backups) {
        const abs = resolveInside(ctx.root, backup.path);
        const backupAbs = resolveInside(ctx.root, backup.backupPath);
        if (!(await lstatOrNull(backupAbs).catch(() => null))?.isFile()) continue;
        if (await lstatOrNull(abs).catch(() => null)) {
            remainingBackups.push(backup);
            continue;
        }
        try {
            await mkdir(dirname(abs), { recursive: true });
            await moveFile(backupAbs, abs);
            touchedDirs.push(dirname(backupAbs));
        } catch (error) {
            ctx.logger.warn(`could not restore ${backup.path}`, error);
            remainingBackups.push(backup);
        }
    }

    const targetRoot = resolveTargetDir(ctx, record);
    // Deepest first, so a parent is only checked after its children were pruned.
    const dirs = [...new Set(touchedDirs)].sort((a, b) => b.length - a.length);
    for (const dir of dirs) {
        const stopAt = isInside(targetRoot, dir) ? targetRoot : ctx.root;
        await pruneEmptyDirs(dir, stopAt, ctx.protectedDirs);
    }
    return { remainingFiles, remainingBackups, stashed };
}

function resolveTargetDir(ctx: GameContext, record: ModRecord): string {
    const rel = ctx.layout.dirs[record.target];
    return rel === '' ? ctx.root : resolveInside(ctx.root, rel);
}

/** Throws FILE_CONFLICT when any destination belongs to another enabled mod. */
export function assertNoConflicts(records: readonly ModRecord[], dests: readonly string[], ignoreKey: string): void {
    const owners = new Map<string, ModRecord>();
    for (const record of records) {
        if (!record.enabled || record.key === ignoreKey) continue;
        for (const file of record.files) owners.set(file.path.toLowerCase(), record);
    }
    const clashes = new Map<string, string[]>();
    for (const dest of dests) {
        const owner = owners.get(dest.toLowerCase());
        if (owner) clashes.set(owner.name, [...(clashes.get(owner.name) ?? []), dest]);
    }
    const first = [...clashes.entries()][0];
    if (first) {
        const [owner, paths] = first;
        const more = paths.length > 1 ? ` and ${paths.length - 1} more` : '';
        throw new AppError('FILE_CONFLICT', `"${owner}" already installed ${paths[0]}${more}. Disable or uninstall it first.`);
    }
}
