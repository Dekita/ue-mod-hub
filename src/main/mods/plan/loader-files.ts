/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/plan/loader-files.ts
*
* Files a mod brings that belong to a mod loader already installed in the game: some mods bundle
* their own (often different) UE4SS or DNA. By default they are left out of the install so the
* installed loader stays as it is; the user can choose to use the mod's copy instead.
*
* A loader file is one the app's loader install recorded, or (for a loader installed by hand) one of
* the loaders' own core files by name. Only files that are already in the game count.
*
*/
import { lstat } from 'node:fs/promises';
import type { ModloaderKind } from '@shared/types';
import { readRecord } from '../../modloader/record';
import { LOADER_LABELS } from '../../modloader/source';
import { resolveInside } from '../fsutil';
import { fileOwners } from '../placement';
import type { OwnedFiles } from '../placement';

/** The loaders' own core files, by lower-case name (for loaders the app did not install). */
const CORE_FILES: Record<string, ModloaderKind> = {
    'dwmapi.dll': 'ue4ss',
    'ue4ss.dll': 'ue4ss',
    'ue4ss-settings.ini': 'ue4ss',
    'version.dll': 'dna',
    'dna.dll': 'dna',
};

export interface LoaderFile {
    /** Where the mod would put it, relative to the game root (forward slashes). */
    dest: string;
    loader: ModloaderKind;
}

async function exists(root: string, rel: string): Promise<boolean> {
    try {
        return (await lstat(resolveInside(root, rel))).isFile();
    } catch {
        return false;
    }
}

/** A planned file that the hub already manages: another installed mod's, or a mod loader's. */
export interface ManagedFile {
    dest: string;
    /** The other mod's name, or the loader's. */
    owner: string;
    loader: ModloaderKind | null;
}

/**
 * The planned destinations the hub already manages: files another switched-on mod installed (not
 * `ignoreKey`, the mod being installed or updated) and files of an installed mod loader.
 */
export async function managedFiles(
    root: string,
    dests: readonly string[],
    records: readonly OwnedFiles[],
    ignoreKey: string | null,
): Promise<ManagedFile[]> {
    const owners = fileOwners(records, ignoreKey);
    const found: ManagedFile[] = [];
    const rest: string[] = [];
    for (const dest of dests) {
        const owner = owners.get(dest.toLowerCase());
        if (owner) found.push({ dest, owner: owner.name, loader: null });
        else rest.push(dest);
    }
    for (const file of await installedLoaderFiles(root, rest)) found.push({ dest: file.dest, owner: LOADER_LABELS[file.loader], loader: file.loader });
    return found;
}

/** The planned destinations that are files of an installed mod loader. */
export async function installedLoaderFiles(root: string, dests: readonly string[]): Promise<LoaderFile[]> {
    const record = await readRecord(root).catch(() => null);
    const recorded = new Map<string, ModloaderKind>();
    for (const kind of ['ue4ss', 'dna'] as const) {
        for (const file of record?.loaders[kind]?.files ?? []) recorded.set(file.toLowerCase(), kind);
        for (const part of Object.values(record?.parts?.[kind] ?? {})) for (const file of part?.files ?? []) recorded.set(file.toLowerCase(), kind);
    }
    const found: LoaderFile[] = [];
    for (const dest of dests) {
        const key = dest.toLowerCase();
        const loader = recorded.get(key) ?? CORE_FILES[key.slice(key.lastIndexOf('/') + 1)];
        if (loader && (await exists(root, dest))) found.push({ dest, loader });
    }
    return found;
}
