import { lstat, readdir, realpath } from 'node:fs/promises';
import { join, relative, isAbsolute } from 'node:path';
import { AppError } from '@shared/errors';

function isInside(root: string, candidate: string): boolean {
    const rel = relative(root, candidate);
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * Walks an extraction folder and throws ARCHIVE_UNSAFE unless every item is a plain file or
 * directory that physically lives inside it (no symlinks, junctions, devices or escapes).
 */
export async function verifyExtractedTree(destDir: string): Promise<void> {
    const root = await realpath(destDir);
    const pending = [root];
    while (pending.length > 0) {
        const dir = pending.pop() as string;
        for (const name of await readdir(dir)) {
            const full = join(dir, name);
            const info = await lstat(full);
            if (info.isSymbolicLink()) throw new AppError('ARCHIVE_UNSAFE', `The archive created a link, which is not allowed: ${relative(root, full)}`);
            if (!info.isFile() && !info.isDirectory()) throw new AppError('ARCHIVE_UNSAFE', `The archive created an unsupported item: ${relative(root, full)}`);
            if (!isInside(root, await realpath(full))) throw new AppError('ARCHIVE_UNSAFE', `The archive wrote outside its folder: ${relative(root, full)}`);
            if (info.isDirectory()) pending.push(full);
        }
    }
}
