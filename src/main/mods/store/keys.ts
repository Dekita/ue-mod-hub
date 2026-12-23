/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/store/keys.ts
* 
* Builds and validates mod keys and slugs for Nexus and locally installed mods.
* 
*/
import { ARCHIVE_FILE } from '../../archive';

/** The key of a mod's main file, or with `fileId` of another file from the same page installed next to it. */
export function nexusKey(modId: number, fileId?: number): string {
    return fileId === undefined ? `nexus:${modId}` : `nexus:${modId}:${fileId}`;
}

/** True for the key of a file installed next to the mod's main file (`nexus:<modId>:<fileId>`). */
export function isExtraFileKey(key: string): boolean {
    return /^nexus:\d+:\d+$/.test(key);
}

/** A local mod's name as the part of its key after "local:": lower case, [a-z0-9._-], never ending in a dot or dash. */
export function localSlug(name: string): string {
    const slug = name
        .normalize('NFKD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/^[^a-z0-9]+/, '')
        .slice(0, 121)
        // Windows drops trailing dots (and spaces) from names, so "mod." and "mod" would be one folder.
        .replace(/[-.]+$/, '');
    return slug === '' ? 'mod' : slug;
}

export function localKey(name: string): string {
    return `local:${localSlug(name)}`;
}

/** Display name from an archive file name: "Cool_Mod-123-1-0-1719888927.zip" → "Cool Mod". */
export function nameFromFileName(fileName: string, modId?: number): string {
    let stem = fileName.replace(ARCHIVE_FILE, '');
    if (modId !== undefined) {
        const marker = stem.indexOf(`-${modId}-`);
        if (marker > 0) stem = stem.slice(0, marker);
    }
    const name = stem.replace(/[_]+/g, ' ').trim();
    return name === '' ? (modId !== undefined ? `Mod ${modId}` : 'Local mod') : name.slice(0, 120);
}
