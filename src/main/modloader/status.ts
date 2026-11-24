import type { ModloaderSpec, ModloaderStatus, NexusState } from '@shared/types';
import type { ResolvedGame } from '../core';
import { LOADER_DRIVERS } from './drivers';
import { legacyVersion, readLegacyRecord, readRecord } from './record';
import type { ModloaderRecord } from './record';
import { sourceHints } from './source';

export const NO_NEXUS: NexusState = { hasKey: false, account: null, rateLimits: null };

/** Status of a loader that could not be looked at (game folder missing): not installed. */
export function baseStatus(spec: ModloaderSpec, nexus: NexusState): ModloaderStatus {
    return {
        kind: spec.kind,
        state: 'notInstalled',
        required: spec.required,
        installedVersion: null,
        installedFrom: null,
        external: false,
        ...sourceHints(spec, nexus),
    };
}

async function statusOf(game: ResolvedGame, spec: ModloaderSpec, record: ModloaderRecord | null, nexus: NexusState): Promise<ModloaderStatus> {
    const base = baseStatus(spec, nexus);
    const entry = record?.loaders[spec.kind];
    if (entry) return { ...base, state: 'installed', installedVersion: entry.installedVersion, installedFrom: entry.installedFrom };
    if (!(await LOADER_DRIVERS[spec.kind].detect(game))) return base;
    if (spec.kind === 'ue4ss') {
        const legacy = await readLegacyRecord(game.paths.root);
        if (legacy) return { ...base, state: 'installed', installedVersion: legacyVersion(legacy) };
    }
    return { ...base, state: 'installed', external: true };
}

/** One status per loader the game supports, in config order. No network calls. */
export async function modloaderStatuses(game: ResolvedGame, nexus: NexusState): Promise<ModloaderStatus[]> {
    const record = await readRecord(game.paths.root).catch(() => null);
    return Promise.all(game.modloaderSpecs.map((spec) => statusOf(game, spec, record, nexus)));
}
