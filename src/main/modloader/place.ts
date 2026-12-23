/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/modloader/place.ts
* 
* Copies loader files into a game folder with tracking so an install can be rolled back exactly.
* 
*/
import { copyFile, lstat, mkdir, readdir, rename, rm, rmdir, stat } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { AppError } from '@shared/errors';
import type { BackupEntry, FileSums, PlacedFiles } from './record';
import { isAppOwned, isInside, toRelative } from './record';
import { hashFile, pathExists as exists } from '../base/fs';
import { writeTextFileAtomic } from '../base/json-file';
import { isRetryableFsError } from '../base/atomic-write';
import { fileChanged } from '../game-files/sums';
import type { FileSum } from '../game-files/sums';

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
    /** Files of a previous install moved aside by `removeStale`: put back on rollback. */
    private readonly removed = new Map<string, string>();
    /** Originals saved for good (restored on uninstall), relative to root. */
    private readonly kept: BackupEntry[] = [];
    /** Files of the previous install left exactly as they are (see `keepFile`): recorded, never rolled back. */
    private readonly untouched = new Set<string>();
    /** The player's files moved to another place in the game (see `moveFile`), new path to old: moved back on rollback, never recorded. */
    private readonly moved = new Map<string, string>();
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
        return { files: [...this.files, ...this.untouched].sort(), dirs: [...this.dirs].sort() };
    }

    /**
     * Records the file already at `dest` as part of this install without writing to it (the user's own
     * settings on a reinstall). It stays the loader's file, so an uninstall still removes it, but a
     * rollback leaves it alone.
     */
    keepFile(dest: string): void {
        const target = this.inside(dest);
        const rel = toRelative(this.root, target);
        if (!this.files.has(rel)) this.untouched.add(rel);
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
        const { target, rel } = await this.claim(dest, options);
        try {
            await copyFile(source, target);
        } catch (error) {
            if (isRetryableFsError(error)) throw lockedError('loader', [rel]);
            throw error;
        }
    }

    /**
     * Writes `text` to `dest` as `placeFile` copies a file there: what was at `dest` is saved first, so a
     * rollback puts it back (also a file kept with `keepFile`, which is the install's own from then on).
     */
    async writeText(dest: string, text: string): Promise<void> {
        const { target, rel } = await this.claim(dest, {});
        try {
            await writeTextFileAtomic(target, text);
        } catch (error) {
            if (isRetryableFsError(error)) throw lockedError('loader', [rel]);
            throw error;
        }
    }

    /** The checked destination of a write, its parent folders made and what was there saved for a rollback. */
    private async claim(dest: string, options: { keepOriginal?: boolean }): Promise<{ target: string; rel: string }> {
        const target = this.inside(dest);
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
        // Tracked before the copy: a copy that fails halfway still has its original put back on rollback.
        this.files.add(rel);
        this.untouched.delete(rel);
        return { target, rel };
    }

    /**
     * `dest` resolved, or an ARCHIVE_UNSAFE error: nothing is written outside the game folder, and
     * nothing over the app's own files in it (its records and the originals it saved).
     */
    private inside(dest: string): string {
        const target = resolve(dest);
        if (!isInside(this.root, target)) throw new AppError('ARCHIVE_UNSAFE', `Refusing to write outside the game folder: ${dest}`);
        if (isAppOwned(toRelative(this.root, target))) throw new AppError('ARCHIVE_UNSAFE', `Refusing to write over one of the app's own files: ${toRelative(this.root, target)}`);
        return target;
    }

    /**
     * Moves a file that is not the loader's (the player's own mod) to another place inside the game
     * root. It does not become part of the install: it is not recorded, so an uninstall leaves it, and a
     * rollback puts it back where it was. A file already at `dest` is never replaced (false is returned).
     */
    async moveFile(source: string, dest: string): Promise<boolean> {
        const from = resolve(source);
        const target = resolve(dest);
        if (!isInside(this.root, from) || !isInside(this.root, target)) throw new AppError('ARCHIVE_UNSAFE', `Refusing to move a file outside the game folder: ${dest}`);
        if (isAppOwned(toRelative(this.root, from)) || isAppOwned(toRelative(this.root, target))) throw new AppError('ARCHIVE_UNSAFE', `Refusing to move one of the app's own files: ${dest}`);
        if (await exists(target)) return false;
        await this.ensureDir(dirname(target));
        const rel = toRelative(this.root, target);
        try {
            await rename(from, target).catch(async () => {
                await copyFile(from, target);
                await rm(from);
            });
        } catch (error) {
            // Copied but still at its old place (held open): it stays there, and the copy goes.
            if (await exists(from)) await rm(target, { force: true }).catch(() => undefined);
            if (isRetryableFsError(error)) throw lockedError('mod', [toRelative(this.root, from)]);
            throw error;
        }
        this.moved.set(rel, toRelative(this.root, from));
        return true;
    }

    /** Folders (relative to root) that `moveFile` took files out of: removed after the install when nothing is left in them. */
    emptiedDirs(): string[] {
        return relativeDirsOf(this.root, [...this.moved.values()]);
    }

    /**
     * Takes files of the previous install (relative to root) out of the game by moving them into the
     * scratch folder, so a later failure can put them back. Files that changed since they were installed
     * (see `sums`) are left alone and returned in `kept`; locked ones in `failed`.
     */
    async removeStale(files: string[], sums: FileSums | undefined): Promise<{ failed: string[]; kept: string[] }> {
        const failed: string[] = [];
        const kept: string[] = [];
        for (const rel of files) {
            const target = resolve(this.root, rel);
            if (!isInside(this.root, target) || !(await isRegularFile(target))) continue;
            if (await changedSince(target, sums?.[rel])) {
                kept.push(rel);
                continue;
            }
            const backup = join(this.backupDir, `stale-${this.backupCount++}`);
            try {
                await mkdir(this.backupDir, { recursive: true });
                await rename(target, backup).catch(async () => {
                    await copyFile(target, backup);
                    await rm(target);
                });
                this.removed.set(rel, backup);
            } catch {
                failed.push(rel);
            }
        }
        return { failed, kept };
    }

    /** Size and SHA-1 of every placed file as it is now (after patches and settings were applied). */
    async sums(): Promise<FileSums> {
        const sums: FileSums = {};
        for (const rel of [...this.files, ...this.untouched].sort()) {
            const target = join(this.root, rel);
            if (await isRegularFile(target)) sums[rel] = await hashFile(target);
        }
        return sums;
    }

    /**
     * Copies the contents of `sourceDir` into `destDir`. Symlinks are refused. A file `keep` answers
     * true for (its absolute destination) is not copied: the one already there is kept (see `keepFile`).
     * A file `foreign` answers true for is another tool's: the one already there is saved before it is
     * replaced (see `placeFile`'s `keepOriginal`).
     */
    async placeTree(
        sourceDir: string,
        destDir: string,
        signal?: AbortSignal,
        onFile?: (rel: string) => void,
        keep?: (dest: string) => Promise<boolean>,
        foreign?: (dest: string) => boolean,
    ): Promise<void> {
        for (const entry of await readdir(sourceDir, { withFileTypes: true })) {
            if (signal?.aborted) throw new AppError('CANCELLED', 'Cancelled');
            const from = join(sourceDir, entry.name);
            const to = join(destDir, entry.name);
            if (entry.isSymbolicLink()) throw new AppError('ARCHIVE_UNSAFE', `Links are not allowed: ${entry.name}`);
            if (entry.isDirectory()) {
                await this.ensureDir(to);
                await this.placeTree(from, to, signal, onFile, keep, foreign);
            } else if (entry.isFile()) {
                if (await keep?.(to)) this.keepFile(to);
                else await this.placeFile(from, to, { keepOriginal: foreign?.(to) ?? false });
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
        for (const [rel, backup] of this.removed) {
            const target = join(this.root, rel);
            try {
                await mkdir(dirname(target), { recursive: true });
                await rename(backup, target).catch(() => copyFile(backup, target));
            } catch {
                // keep going
            }
        }
        for (const [rel, from] of this.moved) {
            const source = join(this.root, from);
            try {
                await mkdir(dirname(source), { recursive: true });
                if (!(await exists(source))) await rename(join(this.root, rel), source);
            } catch {
                // keep going
            }
        }
        for (const entry of this.kept) await rm(join(this.root, entry.backup), { force: true }).catch(() => undefined);
        await removeEmptyDirs(this.root, [...this.dirs, ...relativeDirsOf(this.root, this.kept.map((k) => k.backup))]);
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

async function isRegularFile(path: string): Promise<boolean> {
    try {
        return (await lstat(path)).isFile();
    } catch {
        return false;
    }
}

/** True when the file no longer has the recorded size or hash (false when nothing was recorded). */
const changedSince = async (path: string, sum: FileSum | undefined): Promise<boolean> => (sum ? fileChanged(path, sum) : false);

/**
 * Removes recorded files (relative to root, inside it only). Missing files count as removed;
 * files that cannot be deleted (locked by a running game) are returned in `failed`. Files that
 * changed since they were installed (per `sums`) are left in place and returned in `kept`.
 */
export async function removeFiles(root: string, files: string[], sums?: FileSums): Promise<{ removed: number; failed: string[]; kept: string[] }> {
    let removed = 0;
    const failed: string[] = [];
    const kept: string[] = [];
    for (const rel of files) {
        const target = resolve(root, rel);
        if (!isInside(root, target)) continue;
        try {
            if ((await lstat(target)).isDirectory()) continue;
        } catch {
            continue; // already gone
        }
        if (await changedSince(target, sums?.[rel])) {
            kept.push(rel);
            continue;
        }
        try {
            await rm(target, { force: true });
            removed++;
        } catch {
            failed.push(rel);
        }
    }
    return { removed, failed, kept };
}

export function relativeDirsOf(root: string, files: string[]): string[] {
    const dirs = new Set<string>();
    for (const file of files) {
        for (let dir = dirname(resolve(root, file)); isInside(root, dir); dir = dirname(dir)) dirs.add(relative(root, dir));
    }
    return [...dirs];
}
