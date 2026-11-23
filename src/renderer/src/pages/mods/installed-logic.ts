/** Pure filtering / sorting / matching for the Installed view. */
import type { InstalledMod, ModUpdate, VerifyReport } from '@shared/types';

export type InstalledFilter = 'all' | 'enabled' | 'disabled' | 'updates' | 'problems';
export type InstalledSort = 'name' | 'recent' | 'location' | 'status';

export interface InstalledQuery {
    search: string;
    filter: InstalledFilter;
    sort: InstalledSort;
}

export interface InstalledContext {
    updates: ReadonlyMap<string, ModUpdate>;
    issues: ReadonlyMap<string, VerifyReport>;
    /** True when UE4SS is not installed for the game (mods that need it are a problem). */
    loaderMissing: boolean;
}

/**
 * Updates that still apply to what is installed. A stale result (the mod was updated or replaced
 * since the check) is dropped, so "Update" never re-installs the same file.
 */
export function matchUpdates(mods: readonly InstalledMod[], updates: readonly ModUpdate[] | undefined): Map<string, ModUpdate> {
    const result = new Map<string, ModUpdate>();
    if (!updates?.length) return result;
    const byKey = new Map(mods.map((m) => [m.key, m]));
    for (const update of updates) {
        const mod = byKey.get(update.modKey);
        if (!mod?.nexus) continue;
        if (mod.nexus.modId !== update.modId) continue;
        if (mod.nexus.fileId !== update.installedFileId) continue;
        if (update.latestFileId === mod.nexus.fileId) continue;
        result.set(mod.key, update);
    }
    return result;
}

/** Verify reports with problems, keyed by mod. */
export function issuesByKey(reports: readonly VerifyReport[] | undefined): Map<string, VerifyReport> {
    const result = new Map<string, VerifyReport>();
    for (const report of reports ?? []) if (!report.ok) result.set(report.modKey, report);
    return result;
}

export function needsLoader(mod: Pick<InstalledMod, 'target'>): boolean {
    return mod.target === 'ue4ssMods' || mod.target === 'logicMods';
}

export function hasProblem(mod: InstalledMod, ctx: InstalledContext): boolean {
    return !mod.archiveAvailable || ctx.issues.has(mod.key) || (ctx.loaderMissing && needsLoader(mod));
}

function matchesSearch(mod: InstalledMod, needle: string): boolean {
    if (!needle) return true;
    if (mod.name.toLowerCase().includes(needle)) return true;
    if (mod.archiveName.toLowerCase().includes(needle)) return true;
    if (mod.summary?.toLowerCase().includes(needle)) return true;
    if (mod.nexus && String(mod.nexus.modId) === needle.replace(/^#/, '')) return true;
    return false;
}

function compareName(a: InstalledMod, b: InstalledMod): number {
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }) || a.key.localeCompare(b.key);
}

const COMPARE: Record<InstalledSort, (a: InstalledMod, b: InstalledMod) => number> = {
    name: compareName,
    recent: (a, b) => b.installedAt.localeCompare(a.installedAt) || compareName(a, b),
    location: (a, b) => a.target.localeCompare(b.target) || compareName(a, b),
    status: (a, b) => Number(b.enabled) - Number(a.enabled) || compareName(a, b),
};

/** Applies search, filter and sort. Never mutates the input. */
export function filterInstalled(mods: readonly InstalledMod[], query: InstalledQuery, ctx: InstalledContext): InstalledMod[] {
    const needle = query.search.trim().toLowerCase();
    const filtered = mods.filter((mod) => {
        if (!matchesSearch(mod, needle)) return false;
        switch (query.filter) {
            case 'enabled':
                return mod.enabled;
            case 'disabled':
                return !mod.enabled;
            case 'updates':
                return ctx.updates.has(mod.key);
            case 'problems':
                return hasProblem(mod, ctx);
            default:
                return true;
        }
    });
    return filtered.sort(COMPARE[query.sort]);
}

/** Counts for the filter menu. */
export function countInstalled(mods: readonly InstalledMod[], ctx: InstalledContext): Record<InstalledFilter, number> {
    let enabled = 0;
    let updates = 0;
    let problems = 0;
    for (const mod of mods) {
        if (mod.enabled) enabled++;
        if (ctx.updates.has(mod.key)) updates++;
        if (hasProblem(mod, ctx)) problems++;
    }
    return { all: mods.length, enabled, disabled: mods.length - enabled, updates, problems };
}
