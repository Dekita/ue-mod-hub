/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/base/fs-paths.ts
* 
* Provides path helpers that decide whether a candidate path stays inside a root folder.
* 
* Containment checks on absolute paths (no fs).
* 
*/
import { isAbsolute, relative, sep } from 'node:path';

/**
 * True when a `path.relative()` result leaves its base: "..", "../x" or another drive. Names
 * that merely start with two dots ("..data/x") stay inside.
 */
export function leavesBase(rel: string): boolean {
    return rel === '..' || rel.startsWith(`..${sep}`) || rel.startsWith('../') || isAbsolute(rel);
}

/** True when `candidate` is strictly inside `root`. */
export function isInside(root: string, candidate: string): boolean {
    const rel = relative(root, candidate);
    return rel !== '' && !leavesBase(rel);
}

/** True when `candidate` is `root` or inside it. */
export function isInsideOrEqual(root: string, candidate: string): boolean {
    return !leavesBase(relative(root, candidate));
}
