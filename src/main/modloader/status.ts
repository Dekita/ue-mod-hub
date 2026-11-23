import { join } from 'node:path';
import type { ModloaderStatus } from '@shared/types';
import type { ResolvedGame } from '../core';
import { isDirectory, isFile } from '../games/validate';
import { readLegacyRecord, readRecord } from './record';

/** Loader files present in the binaries folder, whoever put them there. */
export async function hasLoaderFiles(binaries: string): Promise<boolean> {
    return (await isFile(join(binaries, 'dwmapi.dll'))) || (await isDirectory(join(binaries, 'ue4ss'))) || (await isFile(join(binaries, 'UE4SS.dll')));
}

export async function modloaderStatus(game: ResolvedGame): Promise<ModloaderStatus> {
    const spec = game.modloaderSpec;
    if (!spec) return { state: 'unsupported', required: false, channel: null, installedVersion: null, external: false };
    const base = { required: spec.required, channel: spec.channel };

    const record = await readRecord(game.paths.root);
    if (record?.loader) {
        return { state: 'installed', required: spec.required, channel: record.loader.channel, installedVersion: record.loader.installedVersion, external: false };
    }
    const present = await hasLoaderFiles(game.paths.binaries);
    if (present) {
        const legacy = await readLegacyRecord(game.paths.root);
        if (legacy) {
            const version = legacy.file?.replace(/^UE4SS_/i, '').replace(/\.zip$/i, '') ?? null;
            return { ...base, state: 'installed', installedVersion: version, external: false };
        }
        return { ...base, state: 'installed', installedVersion: null, external: true };
    }
    return { ...base, state: 'notInstalled', installedVersion: null, external: false };
}
