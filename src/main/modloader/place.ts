import { copyFile, lstat, mkdir, readdir, rename, rm, rmdir, stat } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { AppError } from '@shared/errors';
import type { BackupEntry, PlacedFiles } from './record';
import { isInside, toRelative } from './record';

const LOCKED_CODES = new Set(['EBUSY', 'EPERM', 'EACCES']);

/** "Close the game" error for a file a running game keeps open. */
export function lockedError(what: string, files: string[]): AppError {
    return new AppError('IO', `${files.length} ${what} file(s) could not be changed, e.g. ${files[0] ?? ''}. Close the game and try again.`);
}

/**
 * Tracks everything copied into a game folder during one install so it can be recorded, or rolled
 * back exactly (created files removed, overwritten files restored, created dirs removed).
 */
export class Placement {
    readonly files = new Set<string>();
    readonly dirs = new Set<string>();
    private readonly backups = new Map<string, string>();
    /** Originals saved for good (restored on uninstall), relative to root. */
    private readonly kept: BackupEntry[] = [];
    private backupCount = 0;

    /**
     * @param backupDir scratch folder for rollback copies (deleted after the install)
     * @param keepDir folder inside `root` for originals that must outlive the install (see `placeFile`'s `keepOriginal`)
     */
    constructor(
        readonly root: string,
        private readonly backupDir: string,
        private readonly keepDir: string | null = null,
    ) {}

    result(): PlacedFiles {
        return { files: [...this.files].sort(), dirs: [...this.dirs].sort() };
    }

    /** Originals saved with `keepOriginal`. */
    keptBackups(): BackupEntry[] {
        return [...this.kept];
    }

    private async ensureDir(dir: string): Promise<void> {
        const missing: string[] = [];
        for (let current = dir; !(await exists(current)); current = dirname(current)) {
            if (!isInside(this.root, current)) break;
            missing.unshift(current);
        }
        for (const path of missing) {
            await mkdir(path);
            this.dirs.add(toRelative(this.root, path));
        }
    }

    /**
     * Copies one file to `dest` (absolute, must be inside the game root). With `keepOriginal`, a file
     * already there is also saved under `keepDir` (mirroring its path) so an uninstall can put it back.
     */
    async placeFile(source: string, dest: string, options: { keepOriginal?: boolean } = {}): Promise<void> {
        const target = resolve(dest);
        if (!isInside(this.root, target)) throw new AppError('ARCHIVE_UNSAFE', `Refusing to write outside the game folder: ${dest}`);
        await this.ensureDir(dirname(target));
        const rel = toRelative(this.root, target);
        if (!this.files.has(rel) && !this.backups.has(rel) && (await exists(target))) {
            const backup = join(this.backupDir, String(this.backupCount++));
            await mkdir(this.backupDir, { recursive: true });
            await copyFile(target, backup);
            this.backups.set(rel, backup);
            if (options.keepOriginal && this.keepDir) {
                const kept = join(this.keepDir, ...rel.split('/'));
                if (!isInside(this.root, kept)) throw new AppError('INTERNAL', 'The backup folder must be inside the game folder');
                if (!(await exists(kept))) {
                    await mkdir(dirname(kept), { recursive: true });
                    await copyFile(target, kept);
                    this.kept.push({ path: rel, backup: toRelative(this.root, kept) });
                }
            }
        }
        try {
            await copyFile(source, target);
        } catch (error) {
            if (LOCKED_CODES.has((error as NodeJS.ErrnoException).code ?? '')) throw lockedError('loader', [rel]);
            throw error;
        }
        this.files.add(rel);
    }

    /** Copies the contents of `sourceDir` into `destDir`. Symlinks are refused. */
    async placeTree(sourceDir: string, destDir: string, signal?: AbortSignal, onFile?: (rel: string) => void): Promise<void> {
        for (const entry of await readdir(sourceDir, { withFileTypes: true })) {
            if (signal?.aborted) throw new AppError('CANCELLED', 'Cancelled');
            const from = join(sourceDir, entry.name);
            const to = join(destDir, entry.name);
            if (entry.isSymbolicLink()) throw new AppError('ARCHIVE_UNSAFE', `Links are not allowed: ${entry.name}`);
            if (entry.isDirectory()) {
                await this.ensureDir(to);
                await this.placeTree(from, to, signal, onFile);
            } else if (entry.isFile()) {
                await this.placeFile(from, to);
                onFile?.(toRelative(this.root, to));
            }
        }
    }

    /** Undoes everything placed so far. Best effort: never throws. */
    async rollback(): Promise<void> {
        for (const rel of this.files) {
            const target = join(this.root, rel);
            const backup = this.backups.get(rel);
            try {
                if (backup) await rename(backup, target).catch(() => copyFile(backup, target));
                else await rm(target, { force: true });
            } catch {
                // keep going: remove as much as possible
            }
        }
        for (const entry of this.kept) await rm(join(this.root, entry.backup), { force: true }).catch(() => undefined);
        await removeEmptyDirs(this.root, [...this.dirs, ...relativeDirsOf(this.root, this.kept.map((k) => k.backup))]);
    }
}

async function exists(path: string): Promise<boolean> {
    try {
        await lstat(path);
        return true;
    } catch {
        return false;
    }
}

/** Removes the given dirs (relative to root) when empty, deepest first. */
export async function removeEmptyDirs(root: string, dirs: string[]): Promise<void> {
    const absolute = dirs.map((d) => resolve(root, d)).filter((d) => isInside(root, d));
    absolute.sort((a, b) => b.split(sep).length - a.split(sep).length || b.length - a.length);
    for (const dir of absolute) {
        try {
            if ((await stat(dir)).isDirectory() && (await readdir(dir)).length === 0) await rmdir(dir);
        } catch {
            // missing or not empty
        }
    }
}

/**
 * Removes recorded files (relative to root, inside it only). Missing files count as removed;
 * files that cannot be deleted (locked by a running game) are returned in `failed`.
 */
export async function removeFiles(root: string, files: string[]): Promise<{ removed: number; failed: string[] }> {
    let removed = 0;
    const failed: string[] = [];
    for (const rel of files) {
        const target = resolve(root, rel);
        if (!isInside(root, target)) continue;
        try {
            if ((await lstat(target)).isDirectory()) continue;
        } catch {
            continue; // already gone
        }
        try {
            await rm(target, { force: true });
            removed++;
        } catch {
            failed.push(rel);
        }
    }
    return { removed, failed };
}

export function relativeDirsOf(root: string, files: string[]): string[] {
    const dirs = new Set<string>();
    for (const file of files) {
        for (let dir = dirname(resolve(root, file)); isInside(root, dir); dir = dirname(dir)) dirs.add(relative(root, dir));
    }
    return [...dirs];
}
