/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/shared/rel-path.ts
* 
* Helpers for forward-slash relative paths of archive entries and install destinations, with no fs
* access.
* 
* Forward-slash relative paths (archive entries, install destinations). No fs, no node:path.
* 
*/

/** Windows separators to forward slashes. */
export const toSlash = (path: string): string => path.replace(/\\/g, '/');

/** Joins the non-empty parts with "/" (undefined and '' are skipped). */
export const joinRel = (...parts: (string | undefined)[]): string => parts.filter((part): part is string => !!part).join('/');

/** The folder holding `path` ('' at the top). */
export const dirOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
