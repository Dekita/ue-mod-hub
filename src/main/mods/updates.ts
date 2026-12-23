/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/updates.ts
* 
* Detects updates for installed Nexus mods by comparing versions against the newest main file.
* 
* Update detection for installed Nexus mods (port of the old mod-check logic, with a correct version compare).
* 
*/
import type { NexusFile } from '@shared/types';

/** Words that mark a version as coming before the release of the same number ("1.0-rc1" < "1.0"). */
const PRE_RELEASE = new Set(['alpha', 'beta', 'rc', 'pre', 'preview', 'dev', 'snapshot', 'nightly']);

/** A version as its runs of digits and of letters, in order: "v1.0-rc1" → [1, 0, "rc", 1]. A leading "v" or other prefix is dropped. */
function versionParts(version: string): (number | string)[] {
    const parts = version.toLowerCase().replace(/^[^0-9]*/, '').match(/\d+|[a-z]+/g) ?? [];
    return parts.map((part) => (/^\d/.test(part) ? Number(part) : part));
}

/** How a part ranks against the end of the other version: a pre-release word is below it, a zero level with it, anything else above. */
function rankAgainstEnd(part: number | string): number {
    if (typeof part === 'number') return part === 0 ? 0 : 1;
    return PRE_RELEASE.has(part) ? -1 : 1;
}

/**
 * Compares versions part by part ("1.10" > "1.9", "1.2" = "1.2.0", "1.0-rc1" < "1.0" < "1.0b" < "1.1").
 * Numbers compare as numbers and never run together across a separator.
 */
export function compareVersions(a: string, b: string): number {
    const left = versionParts(a);
    const right = versionParts(b);
    for (let i = 0; i < Math.max(left.length, right.length); i++) {
        const l = left[i];
        const r = right[i];
        let diff: number;
        if (l === undefined || r === undefined) {
            // The shorter version ended: what the longer one adds decides ("-rc" less, ".0" same, ".1" or "b" more).
            const rest = (l === undefined ? right : left).slice(i);
            const rank = rest.map(rankAgainstEnd).find((value) => value !== 0) ?? 0;
            return l === undefined ? (rank === 0 ? 0 : -rank) : rank;
        } else if (typeof l === 'number' && typeof r === 'number') {
            diff = l - r;
        } else if (typeof l === 'string' && typeof r === 'string') {
            diff = Number(PRE_RELEASE.has(r)) - Number(PRE_RELEASE.has(l)) || l.localeCompare(r);
        } else {
            // A number against a word at the same place: "1.0.1" is above "1.0-rc" and "1.0b".
            diff = typeof l === 'number' ? 1 : -1;
        }
        if (diff !== 0) return diff > 0 ? 1 : -1;
    }
    return 0;
}

const uploadedAt = (f: NexusFile): number => (f.uploadedAt ? Date.parse(f.uploadedAt) || 0 : 0);

/** The file a user should be on: the newest main file (primary first), or null when there is none. */
export function newestMainFile(files: readonly NexusFile[]): NexusFile | null {
    const main = files.filter((f) => f.category === 'main');
    if (main.length === 0) return null;
    return [...main].sort((a, b) => uploadedAt(b) - uploadedAt(a) || Number(b.isPrimary) - Number(a.isPrimary) || b.fileId - a.fileId)[0] ?? null;
}

/**
 * Newer upload of a file installed next to a mod's main file: the newest file with the same name on
 * the mod page and a higher version (old and archived files never count). Null when there is none
 * or the installed file is gone from the list (its name is then unknown).
 */
export function findFileUpdate(files: readonly NexusFile[], installed: { fileId: number; version: string }): NexusFile | null {
    const current = files.find((f) => f.fileId === installed.fileId);
    const name = current?.name.trim().toLowerCase();
    if (!name) return null;
    const newer = files.filter(
        (f) => f.fileId !== installed.fileId && f.name.trim().toLowerCase() === name && f.category !== 'old' && f.category !== 'archived' && compareVersions(f.version, installed.version) > 0,
    );
    return [...newer].sort((a, b) => compareVersions(b.version, a.version) || uploadedAt(b) - uploadedAt(a))[0] ?? null;
}

/**
 * Newer file for an installed one, or null. A different newest main file counts as an update
 * when its version is higher, or when the installed file has been moved to old/archived (or removed).
 */
export function findUpdate(files: readonly NexusFile[], installed: { fileId: number; version: string }): NexusFile | null {
    const latest = newestMainFile(files);
    if (!latest || latest.fileId === installed.fileId) return null;
    const current = files.find((f) => f.fileId === installed.fileId);
    const retired = !current || current.category === 'old' || current.category === 'archived';
    if (compareVersions(latest.version, installed.version) > 0) return latest;
    if (retired && compareVersions(latest.version, installed.version) >= 0) return latest;
    return null;
}
