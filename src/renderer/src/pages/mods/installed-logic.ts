/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/mods/installed-logic.ts
* 
* Pure filtering, sorting and matching logic for the Installed mods view.
* 
*/
import type { InstalledMod, ModloaderKind, ModUpdate, VerifyReport } from '@shared/types';
import { missingLoaderFor } from '@/components/game/modloaders';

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
    /** Loaders the game supports but has not installed (mods that need one are a problem). */
    missingLoaders: ReadonlySet<ModloaderKind>;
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

/**
 * Enabled mods installed on an older build of the game than the one installed now (Steam only:
 * both build ids must be known). A game update is the most common reason mods stop working.
 */
export function installedBeforeUpdate(mods: readonly InstalledMod[], buildId: string | null | undefined): InstalledMod[] {
    if (!buildId) return [];
    return mods.filter((m) => m.enabled && m.gameBuild !== null && m.gameBuild !== buildId);
}

/**
 * The verify reports that still describe what is installed. A report is dropped once its mod is
 * gone (uninstalled) or was installed again after the check (an update, a reinstall): the files
 * on disk are no longer the ones that were checked. `checkedAt` is when the check answered (ms).
 */
export function currentReports(reports: readonly VerifyReport[] | undefined, mods: readonly InstalledMod[], checkedAt: number): VerifyReport[] | undefined {
    if (!reports) return undefined;
    const installedAt = new Map(mods.map((m) => [m.key, Date.parse(m.installedAt)]));
    const current = reports.filter((report) => {
        const at = installedAt.get(report.modKey);
        // An unreadable time keeps the report.
        return at !== undefined && !(at > checkedAt);
    });
    return current.length === reports.length ? (reports as VerifyReport[]) : current;
}

/** Verify reports with problems, keyed by mod. */
export function issuesByKey(reports: readonly VerifyReport[] | undefined): Map<string, VerifyReport> {
    const result = new Map<string, VerifyReport>();
    for (const report of reports ?? []) if (!report.ok) result.set(report.modKey, report);
    return result;
}

/**
 * Order of a mod in the Check Installed Mods table: 0 for file problems or a missing archive,
 * 1 for an available update, 2 for everything else.
 */
export function checkRank(mod: InstalledMod, update: ModUpdate | undefined, issue: VerifyReport | undefined): number {
    return issue || !mod.archiveAvailable ? 0 : update ? 1 : 2;
}

export type ModProblem =
    | { kind: 'filesMissing'; count: number }
    | { kind: 'filesModified'; count: number }
    | { kind: 'archiveMissing' }
    | { kind: 'needsLoader'; loader: ModloaderKind };

/**
 * The most important thing wrong with an installed mod, or null. The one rule for both the
 * Problems filter and the card's warning, so the two never disagree.
 */
export function modProblem(mod: InstalledMod, issue: VerifyReport | undefined, missingLoaders: ReadonlySet<ModloaderKind>): ModProblem | null {
    if (issue?.missing.length) return { kind: 'filesMissing', count: issue.missing.length };
    if (issue?.modified.length) return { kind: 'filesModified', count: issue.modified.length };
    // Without its archive a mod can be neither switched back on nor repaired.
    if (!mod.archiveAvailable) return { kind: 'archiveMissing' };
    const loader = missingLoaderFor(mod, missingLoaders);
    return loader ? { kind: 'needsLoader', loader } : null;
}

export function hasProblem(mod: InstalledMod, ctx: InstalledContext): boolean {
    return modProblem(mod, ctx.issues.get(mod.key), ctx.missingLoaders) !== null;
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
