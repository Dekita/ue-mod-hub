/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/archive/verify-tree.ts
* 
* Checks an extracted folder contains only plain files and directories inside it, rejecting links and
* escapes.
* 
*/
import { realpath } from 'node:fs/promises';
import { AppError } from '@shared/errors';
import { walkTree } from '../base/fs';
import { isInsideOrEqual } from '../base/fs-paths';

/**
 * Walks an extraction folder and throws ARCHIVE_UNSAFE unless every item is a plain file or
 * directory that physically lives inside it (no symlinks, junctions, devices or escapes).
 * Links are listed by lstat and never entered.
 */
export async function verifyExtractedTree(destDir: string): Promise<void> {
    const root = await realpath(destDir);
    for (const { abs, rel, info } of await walkTree(root, { follow: false })) {
        if (info.isSymbolicLink()) throw new AppError('ARCHIVE_UNSAFE', `The archive created a link, which is not allowed: ${rel}`);
        if (!info.isFile() && !info.isDirectory()) throw new AppError('ARCHIVE_UNSAFE', `The archive created an unsupported item: ${rel}`);
        if (!isInsideOrEqual(root, await realpath(abs))) throw new AppError('ARCHIVE_UNSAFE', `The archive wrote outside its folder: ${rel}`);
    }
}
