import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import type { Stats } from 'node:fs';
import { copyFile, lstat, mkdir, readdir, realpath, rename, rmdir, unlink, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { AppError } from '@shared/errors';

export function isInside(root: string, candidate: string): boolean {
    const rel = relative(root, candidate);
    return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}

export function isInsideOrEqual(root: string, candidate: string): boolean {
    return relative(root, candidate) === '' || isInside(root, candidate);
}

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

export const toSlash = (p: string): string => p.split(sep).join('/');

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

const RETRYABLE = new Set(['EPERM', 'EBUSY', 'EACCES']);

async function withRetry<T>(operation: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
        try {
            return await operation();
        } catch (error) {
            const code = (error as NodeJS.ErrnoException).code ?? '';
            if (attempt >= 3 || !RETRYABLE.has(code)) throw error;
            await new Promise((r) => setTimeout(r, 50 * (attempt + 1)));
        }
    }
}

/** Moves a file, falling back to copy + delete across volumes. The destination must not exist. */
export async function moveFile(from: string, to: string): Promise<void> {
    try {
        await withRetry(() => rename(from, to));
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
        await copyFile(from, to);
        await unlink(from);
    }
}

export async function hashFile(path: string, signal?: AbortSignal): Promise<{ size: number; sha1: string }> {
    const hash = createHash('sha1');
    let size = 0;
    const stream = createReadStream(path, { highWaterMark: 1 << 20 });
    try {
        for await (const chunk of stream as AsyncIterable<Buffer>) {
            if (signal?.aborted) throw new AppError('CANCELLED', 'Cancelled');
            hash.update(chunk);
            size += chunk.length;
        }
    } finally {
        stream.destroy();
    }
    return { size, sha1: hash.digest('hex') };
}

/** Writes via a temp file in the same folder and renames over the target. */
export async function writeFileAtomic(path: string, content: string): Promise<void> {
    await mkdir(dirname(path), { recursive: true });
    const temp = `${path}.${randomBytes(4).toString('hex')}.tmp`;
    try {
        await writeFile(temp, content, 'utf8');
        await withRetry(() => rename(temp, path));
    } catch (error) {
        await unlink(temp).catch(() => undefined);
        throw error;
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
