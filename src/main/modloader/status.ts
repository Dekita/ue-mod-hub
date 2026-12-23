/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/modloader/status.ts
* 
* Works out a loader's installed state and version, including the default not-installed status.
* 
*/
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { MissingLoaderPart, ModloaderKind, ModloaderSpec, ModloaderStatus, NexusState } from '@shared/types';
import type { ResolvedGame } from '../core';
import { isFile } from '../base/fs';
import { wildcardMatches } from '../games/catalog/safe-pattern';
import { LOADER_DRIVERS, UE4SS_PROXY } from './drivers';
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
        ...(spec.parts?.length ? { parts: spec.parts.map((part) => ({ id: part.id, name: part.name })) } : {}),
    };
}

/** A file matching `pattern` (relative to `dir`, "*" allowed in the last segment) exists. */
async function matchesFile(dir: string, pattern: string): Promise<boolean> {
    const segments = pattern.split('/').filter(Boolean);
    const name = segments.pop();
    if (!name) return false;
    const folder = join(dir, ...segments);
    if (!name.includes('*')) return isFile(join(folder, name));
    try {
        return (await readdir(folder, { withFileTypes: true })).some((entry) => entry.isFile() && wildcardMatches(name, entry.name));
    } catch {
        return false;
    }
}

/** The spec's parts that are neither recorded as installed by the app nor found by their `detect` file. */
async function missingParts(game: ResolvedGame, spec: ModloaderSpec, record: ModloaderRecord | null, nexus: NexusState): Promise<MissingLoaderPart[]> {
    const missing: MissingLoaderPart[] = [];
    for (const part of spec.parts ?? []) {
        if (record?.parts?.[spec.kind]?.[part.id]) continue;
        if (part.detect && (await matchesFile(game.paths.project, part.detect))) continue;
        missing.push({ id: part.id, name: part.name, ...sourceHints({ ...spec, sources: part.sources }, nexus) });
    }
    return missing;
}

async function statusOf(game: ResolvedGame, spec: ModloaderSpec, record: ModloaderRecord | null, nexus: NexusState): Promise<ModloaderStatus> {
    const status = await coreStatusOf(game, spec, record, nexus);
    if (status.state !== 'installed') return status;
    const missing = await missingParts(game, spec, record, nexus);
    return missing.length ? { ...status, missingParts: missing } : status;
}

async function coreStatusOf(game: ResolvedGame, spec: ModloaderSpec, record: ModloaderRecord | null, nexus: NexusState): Promise<ModloaderStatus> {
    const base = baseStatus(spec, nexus);
    const entry = record?.loaders[spec.kind];
    if (entry) return { ...base, state: 'installed', installedVersion: entry.installedVersion, installedFrom: entry.installedFrom };
    const found = await LOADER_DRIVERS[spec.kind].detect(game);
    if (spec.kind === 'ue4ss') {
        // What the previous app recorded is its install also when only the proxy is left of it; a proxy
        // nobody recorded is not UE4SS (other tools have a dwmapi.dll too).
        const legacy = found || (await isFile(join(game.paths.binaries, UE4SS_PROXY))) ? await readLegacyRecord(game.paths.root) : null;
        if (legacy) return { ...base, state: 'installed', installedVersion: legacyVersion(legacy) };
    }
    if (!found) return base;
    return { ...base, state: 'installed', external: true };
}

/** Every loader kind the app knows, in the order unlisted ones are reported. */
const ALL_KINDS = Object.keys(LOADER_DRIVERS) as ModloaderKind[];

/**
 * One status per loader the game supports, in config order. Then the loaders found installed anyway
 * (by hand), so their log and folder still work: first those the config switched off
 * (`enabled: false`, which can still be reinstalled from their sources), then those it does not list
 * at all (`unlisted`, no source). No network calls.
 */
export async function modloaderStatuses(game: ResolvedGame, nexus: NexusState): Promise<ModloaderStatus[]> {
    const record = await readRecord(game.paths.root).catch(() => null);
    const hidden = game.hiddenModloaderSpecs ?? [];
    const offered = await Promise.all(game.modloaderSpecs.map((spec) => statusOf(game, spec, record, nexus)));
    const found = await Promise.all(hidden.map((spec) => statusOf(game, { ...spec, required: false }, record, nexus)));
    const listed = new Set([...game.modloaderSpecs, ...hidden].map((spec) => spec.kind));
    const unlisted = await Promise.all(
        ALL_KINDS.filter((kind) => !listed.has(kind)).map(async (kind): Promise<ModloaderStatus> => {
            const status = await statusOf(game, { kind, required: false, sources: [], patches: {}, settings: {} }, record, nexus);
            return { ...status, unlisted: true };
        }),
    );
    return [...offered, ...[...found, ...unlisted].filter((status) => status.state === 'installed')];
}
