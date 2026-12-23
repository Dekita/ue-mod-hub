/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/game-files/app-files.ts
* 
* Names of the files and folders the app itself keeps in a game's root folder. Mod archives must
* never write over them.
* 
*/

import { stat } from 'node:fs/promises';
import { join } from 'node:path';

/** Record of installed mods. */
export const MANIFEST_FILE = 'uemodhub.json';
/** The mod operation in progress, so one that was cut short can be undone (see mods/journal.ts). */
export const MOD_JOURNAL_FILE = 'uemodhub.journal.json';
/** Record of installed mod loaders. */
export const MODLOADER_RECORD_FILE = 'uemodhub.modloader.json';
/** The previous app (PalHUB)'s per-game record: read to import what it installed. */
export const LEGACY_CONFIG_FILE = 'palhub.config.json';
/** What the legacy record is renamed to once its mods are in the manifest (so it is plainly no longer used). */
export const LEGACY_IMPORTED_FILE = 'palhub.config.json.imported';
/** Originals replaced by mods, by mod key. */
export const MOD_BACKUP_DIR = 'uemodhub-backups';
/** Originals replaced by a loader install, by loader (restored on uninstall). */
export const LOADER_BACKUP_DIR = 'uemodhub.backup';

/** Record files: their temp (`.<pid>.<hex>.tmp`) and set-aside (`.corrupt-<time>`) siblings count too. */
const RESERVED_FILES = [MANIFEST_FILE, MOD_JOURNAL_FILE, MODLOADER_RECORD_FILE, LEGACY_CONFIG_FILE, LEGACY_IMPORTED_FILE].map((name) => name.toLowerCase());
const RESERVED_DIRS = [MOD_BACKUP_DIR, LOADER_BACKUP_DIR].map((name) => name.toLowerCase());

/** The legacy record in `root`: `palhub.config.json`, or the copy renamed after the import; null when neither exists. */
export async function legacyConfigPath(root: string): Promise<string | null> {
    for (const name of [LEGACY_CONFIG_FILE, LEGACY_IMPORTED_FILE]) {
        const path = join(root, name);
        if (await stat(path).then((info) => info.isFile(), () => false)) return path;
    }
    return null;
}

/**
 * True when `rel` (relative to the game root, forward slashes) is one of the app's own files or
 * inside one of its folders. Case-insensitive, like Windows paths.
 */
export function isAppOwnedPath(rel: string): boolean {
    const path = rel.toLowerCase().replace(/^\.\//, '');
    const [first = '', ...rest] = path.split('/');
    if (RESERVED_DIRS.includes(first)) return true;
    if (rest.length > 0) return false;
    return RESERVED_FILES.some((name) => first === name || first.startsWith(`${name}.`));
}
