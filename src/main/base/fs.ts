/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/base/fs.ts
* 
* Provides small async file system helpers: existence checks, recursive tree listing and hashing.
* 
* The yes/no questions about paths never throw (a missing or unreadable path is just "no").
* 
*/
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import type { Stats } from 'node:fs';
import { lstat, readdir, stat } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { AppError } from '@shared/errors';

/** A regular file (links are followed). */
export async function isFile(path: string): Promise<boolean> {
    try {
        return (await stat(path)).isFile();
    } catch {
        return false;
    }
}

/** A directory (links are followed). */
export async function isDirectory(path: string): Promise<boolean> {
    try {
        return (await stat(path)).isDirectory();
    } catch {
        return false;
    }
}

/**
 * A folder path as typed or pasted: surrounding quotes and spaces removed (Explorer's "Copy as path"
 * adds quotes), and a path to a file (the game exe) turned into the folder that holds it.
 */
export async function folderFromInput(input: string): Promise<string> {
    const trimmed = input.trim();
    const quoted = /^"(.*)"$|^'(.*)'$/s.exec(trimmed);
    const cleaned = (quoted ? (quoted[1] ?? quoted[2] ?? '') : trimmed).trim();
    const path = resolve(cleaned);
    return (await isFile(path)) ? dirname(path) : path;
}

/** Anything at all at `path`, a broken link included (links are not followed). */
export async function pathExists(path: string): Promise<boolean> {
    try {
        await lstat(path);
        return true;
    } catch {
        return false;
    }
}

export interface TreeItem {
    /** Absolute path. */
    abs: string;
    /** Path relative to the walked root, forward slashes. */
    rel: string;
    info: Stats;
}

/**
 * Every file and folder under `root` (not `root` itself), depth first. `follow: false` uses lstat,
 * so links are listed as links and never entered. `skipErrors` leaves out what vanished or could
 * not be read instead of throwing.
 */
export async function walkTree(root: string, options: { follow?: boolean; skipErrors?: boolean } = {}): Promise<TreeItem[]> {
    const read = options.follow === false ? lstat : stat;
    const out: TreeItem[] = [];
    const pending = [root];
    while (pending.length > 0) {
        const dir = pending.pop() as string;
        let names: string[];
        try {
            names = await readdir(dir);
        } catch (error) {
            if (options.skipErrors) continue;
            throw error;
        }
        for (const name of names) {
            const abs = join(dir, name);
            let info: Stats;
            try {
                info = await read(abs);
            } catch (error) {
                if (options.skipErrors) continue;
                throw error;
            }
            out.push({ abs, rel: relative(root, abs).split(sep).join('/'), info });
            if (info.isDirectory()) pending.push(abs);
        }
    }
    return out;
}

/** Size and SHA-1 (hex) of a file, read in 1 MB chunks. */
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
