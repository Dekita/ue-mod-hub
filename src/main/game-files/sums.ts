/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/game-files/sums.ts
*
* Checks whether a file the app installed into a game folder is still the one it installed, so
* removal never deletes a file that a game update or the user has rewritten since.
*
*/
import { lstat } from 'node:fs/promises';
import { hashFile } from '../base/fs';

/** Size and SHA-1 (hex) of a file as the app installed it. */
export interface FileSum {
    size: number;
    sha1: string;
}

/**
 * True when the file at `path` no longer has the recorded size or SHA-1. The size is compared first,
 * so most changed files are found without reading them. False when the file cannot be read.
 */
export async function fileChanged(path: string, sum: FileSum): Promise<boolean> {
    try {
        if ((await lstat(path)).size !== sum.size) return true;
        return (await hashFile(path)).sha1 !== sum.sha1;
    } catch {
        return false;
    }
}
