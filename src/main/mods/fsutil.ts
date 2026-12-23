/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/fsutil.ts
* 
* Filesystem helpers for mod files that keep every path inside the game folder and hash, copy and
* remove safely.
* 
*/
import type { Stats } from 'node:fs';
import { copyFile, lstat, mkdir, readdir, realpath, rename, rmdir, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { AppError } from '@shared/errors';
import { isRetryableFsError } from '../base/atomic-write';

import { isInside, isInsideOrEqual } from '../base/fs-paths';


/** Absolute path of a forward-slash path relative to `root`; throws unless it stays strictly inside. */
export function resolveInside(root: string, relPath: string): string {
    if (relPath.includes('\0') || isAbsolute(relPath) || /^[a-zA-Z]:/.test(relPath)) {
        throw new AppError('FORBIDDEN', `Refusing to write outside the game folder: ${relPath}`);
    }
    const abs = resolve(root, ...relPath.split('/'));
    if (!isInside(root, abs)) throw new AppError('FORBIDDEN', `Refusing to write outside the game folder: ${relPath}`);
    return abs;
}

/** Throws unless the existing folder `dir` (after resolving links/junctions) is inside `root`. */
export async function assertRealInside(root: string, dir: string): Promise<void> {
    const [realRoot, realDir] = await Promise.all([realpath(root), realpath(dir)]);
    if (!isInsideOrEqual(realRoot, realDir)) {
        throw new AppError('FORBIDDEN', `A folder in the game directory links outside it: ${relative(root, dir)}`);
    }
}

/**
 * `relPath` (forward slashes, relative to `root`) spelled the way the folders and file already on
 * disk are spelled, so on a case-sensitive file system (Linux) a mod packed with "~Mods" goes into
 * the game's existing "~mods" instead of a second folder. An exact match wins over one that only
 * differs in case; parts that do not exist yet are kept as given. Windows ignores case already.
 */
export async function matchExistingCase(root: string, relPath: string, platform: NodeJS.Platform = process.platform): Promise<string> {
    if (platform === 'win32' || platform === 'darwin') return relPath;
    const parts = relPath.split('/');
    let dir = root;
    for (const [index, part] of parts.entries()) {
        let names: string[];
        try {
            names = await readdir(dir);
        } catch {
            break; // this folder does not exist yet: the rest is new
        }
        if (names.includes(part)) {
            dir = resolve(dir, part);
            continue;
        }
        const lower = part.toLowerCase();
        const other = names.find((name) => name.toLowerCase() === lower);
        if (!other) break;
        parts[index] = other;
        dir = resolve(dir, other);
    }
    return parts.join('/');
}

export async function lstatOrNull(path: string): Promise<Stats | null> {
    try {
        return await lstat(path);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT' || (error as NodeJS.ErrnoException).code === 'ENOTDIR') return null;
        throw error;
    }
}

/** Creates `dir` recursively and returns the folders that did not exist before (outermost first). */
export async function mkdirTracked(dir: string): Promise<string[]> {
    const missing: string[] = [];
    let current = dir;
    while (!(await lstatOrNull(current))) {
        missing.unshift(current);
        const parent = dirname(current);
        if (parent === current) break;
        current = parent;
    }
    if (missing.length > 0) await mkdir(dir, { recursive: true });
    return missing;
}

/**
 * Creates `dir` like `mkdirTracked`, but first checks that the deepest part of it that already
 * exists is really inside `root` (no link or junction leading out), so nothing is ever created
 * outside the game folder. Folders made below a checked folder are plain folders.
 */
export async function mkdirInside(root: string, dir: string): Promise<string[]> {
    let existing = dir;
    while (!(await lstatOrNull(existing))) {
        const parent = dirname(existing);
        if (parent === existing) break;
        existing = parent;
    }
    await assertRealInside(root, existing);
    return mkdirTracked(dir);
}

async function withRetry<T>(operation: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
        try {
            return await operation();
        } catch (error) {
            if (attempt >= 3 || !isRetryableFsError(error)) throw error;
            await new Promise((r) => setTimeout(r, 50 * (attempt + 1)));
        }
    }
}

/** What a move across volumes names its copy while it is being written: `<destination>.uemodhub-part`. */
export const PART_SUFFIX = '.uemodhub-part';
export const partPath = (to: string): string => `${to}${PART_SUFFIX}`;

/**
 * Moves a file, falling back to copy + delete across volumes. The destination must not exist.
 *
 * Across volumes the copy is written beside the destination (see `partPath`) and renamed into place
 * once it is whole, so a move that is cut short never leaves half a file under the destination's
 * name. A copy left behind that way is removed when the unfinished change is undone (see journal.ts).
 */
export async function moveFile(from: string, to: string): Promise<void> {
    try {
        await withRetry(() => rename(from, to));
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
        const part = partPath(to);
        try {
            await copyFile(from, part);
            await withRetry(() => rename(part, to));
        } catch (copyError) {
            await unlink(part).catch(() => undefined);
            throw copyError;
        }
        await unlink(from);
    }
}

export async function unlinkIfExists(path: string): Promise<void> {
    try {
        await unlink(path);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
}

/**
 * Removes `startDir` and its parents while they are empty, stopping at (and never removing)
 * `stopAt` or any folder in `protectedDirs`. Folders outside `stopAt` are never touched.
 */
export async function pruneEmptyDirs(startDir: string, stopAt: string, protectedDirs: ReadonlySet<string>): Promise<void> {
    let current = startDir;
    const isProtected = (dir: string): boolean => protectedDirs.has(dir.toLowerCase());
    while (isInside(stopAt, current) && !isProtected(current)) {
        try {
            if ((await readdir(current)).length > 0) return;
            await rmdir(current);
        } catch {
            return;
        }
        current = dirname(current);
    }
}
