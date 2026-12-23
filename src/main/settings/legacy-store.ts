/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/settings/legacy-store.ts
* 
* Provides access to the previous app's JSON stores for one-time migration.
* Remove together with the migration code once PalHUB-era installs no longer need importing.
* 
*/
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { writeFileAtomicSync } from '../base/atomic-write';

/**
 * Access to the JSON stores written by the previous (pre-rewrite) app, used for one-time
 * migration. The old app kept electron-store files directly in userData:
 *   "[dek.ue.appdata].json"      settings, api key, managed games
 * Very old installs used a "PalHUB Client" profile folder next to the current one.
 * The old files are left in place as the backup; the only thing ever changed in them is the removal
 * of a migrated secret (`removeLegacyValue`).
 */
export type LegacyStoreName = '[dek.ue.appdata]';

export function legacyStoreCandidates(userDataDir: string, name: LegacyStoreName): string[] {
    const file = `${name}.json`;
    const parent = dirname(userDataDir);
    const isDev = userDataDir.endsWith(' (dev)');
    const oldProfile = join(parent, isDev ? 'PalHUB Client (dev)' : 'PalHUB Client');
    return [join(userDataDir, file), join(oldProfile, file)];
}

/**
 * Parsed files by path, with the size and mtime they were parsed at. Settings, secrets and games all
 * read "[dek.ue.appdata]" at start-up (it can be large: it holds the old mod lists); it is parsed once.
 */
const parsedFiles = new Map<string, { mtimeMs: number; size: number; value: Record<string, unknown> | null }>();

function parseOnce(file: string): Record<string, unknown> | null {
    const { mtimeMs, size } = statSync(file);
    const cached = parsedFiles.get(file);
    if (cached && cached.mtimeMs === mtimeMs && cached.size === size) return cached.value;
    let value: Record<string, unknown> | null = null;
    try {
        const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) value = parsed as Record<string, unknown>;
    } catch {
        value = null;
    }
    parsedFiles.set(file, { mtimeMs, size, value });
    return value;
}

/** Parsed content of the first legacy store that exists and is valid JSON, else null. Callers get their own copy. */
export function readLegacyStore(userDataDir: string, name: LegacyStoreName): Record<string, unknown> | null {
    for (const candidate of legacyStoreCandidates(userDataDir, name)) {
        if (!existsSync(candidate)) continue;
        try {
            const value = parseOnce(candidate);
            // unreadable legacy file: try the next candidate
            if (value) return structuredClone(value);
        } catch {
            // vanished between the checks: try the next candidate
        }
    }
    return null;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Deletes `a.b.c` from an object, stored nested or under the flat dotted key. Returns whether anything was removed. */
function deletePath(source: Record<string, unknown>, path: string): boolean {
    let removed = false;
    if (Object.hasOwn(source, path)) {
        delete source[path];
        removed = true;
    }
    const parts = path.split('.');
    const last = parts.pop();
    let current: unknown = source;
    for (const part of parts) {
        if (!isObject(current)) return removed;
        current = current[part];
    }
    if (last !== undefined && isObject(current) && Object.hasOwn(current, last)) {
        delete current[last];
        removed = true;
    }
    return removed;
}

/** Reads `a.b.c` from an object, stored nested or under the flat dotted key. */
function readPath(source: Record<string, unknown>, path: string): unknown {
    if (Object.hasOwn(source, path)) return source[path];
    let current: unknown = source;
    for (const part of path.split('.')) {
        if (!isObject(current)) return undefined;
        current = current[part];
    }
    return current;
}

/** One legacy store that holds the value `removeLegacyValue` is about to remove. */
export interface LegacyValueHolder {
    file: string;
    value: unknown;
    /** True for the store `readLegacyStore` reads (the first usable one); the others were never imported from. */
    imported: boolean;
}

/**
 * Removes one value (e.g. "api-keys.nexus", the plaintext Nexus key) from the legacy stores that
 * have it, leaving the rest of each file as it was. Each file is rewritten atomically. `mayRemove`
 * is asked for every store holding the value and decides whether that copy goes: only the first
 * usable store was ever imported from, so a value in another one may be the only copy there is.
 * Returns the files changed; throws when one could not be rewritten (the value is then still on disk).
 */
export function removeLegacyValue(userDataDir: string, name: LegacyStoreName, path: string, mayRemove: (holder: LegacyValueHolder) => boolean = () => true): string[] {
    const changed: string[] = [];
    let usable = 0;
    for (const candidate of legacyStoreCandidates(userDataDir, name)) {
        let text: string;
        try {
            text = readFileSync(candidate, 'utf8');
        } catch {
            continue;
        }
        let parsed: unknown;
        try {
            parsed = JSON.parse(text);
        } catch {
            // not JSON: nothing readable to remove, and nothing safe to rewrite
            continue;
        }
        if (!isObject(parsed)) continue;
        const imported = usable++ === 0;
        const value = readPath(parsed, path);
        if (value !== undefined && !mayRemove({ file: candidate, value, imported })) continue;
        if (!deletePath(parsed, path)) continue;
        // electron-store wrote these tab-indented; keep the file looking the same
        const indent = /^\{\r?\n( +)"/.exec(text)?.[1] ?? '\t';
        writeFileAtomicSync(candidate, `${JSON.stringify(parsed, null, indent)}\n`);
        parsedFiles.delete(candidate);
        changed.push(candidate);
    }
    return changed;
}
