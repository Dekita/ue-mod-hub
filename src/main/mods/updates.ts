/** Update detection for installed Nexus mods (port of the old mod-check logic, with a correct version compare). */
import type { NexusFile } from '@shared/types';

/** Compares dotted versions numerically ("1.10" > "1.9"); non-digits are ignored like the old app did. */
export function compareVersions(a: string, b: string): number {
    const parts = (v: string): number[] => v.split('.').map((p) => Number(p.replace(/\D/g, '')) || 0);
    const left = parts(a);
    const right = parts(b);
    for (let i = 0; i < Math.max(left.length, right.length); i++) {
        const diff = (left[i] ?? 0) - (right[i] ?? 0);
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
