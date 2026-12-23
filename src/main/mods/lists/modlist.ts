/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/lists/modlist.ts
*
* Works out what applying a collection would do to the installed mods, and keeps the plans made
* from that until they are applied.
*
* Pure apart from the in-memory store. The file formats are in collection.ts.
*
*/
import { randomUUID } from 'node:crypto';
import { AppError } from '@shared/errors';
import type { CollectionInfo, CollectionPlan, CollectionPlanItem, CollectionPlanLoader, CollectionPlanNexus, PlanDownloads } from '@shared/types';
import type { ModRecord } from '../store/manifest';
import { nexusKey } from '../store/keys';
import type { Collection, ListEntry, LocalEntry } from './collection';

export interface PlanOptions {
    /**
     * For a collection saved in the app: whichever file of a mod page is installed stands for the
     * listed one (switching never changes a mod's version), and a mod it switches off that is not
     * installed is left alone. Without it the listed files are the ones wanted, exactly.
     */
    follow?: boolean;
    /** The collection's mods without a Nexus page, found by their key. */
    local?: readonly LocalEntry[];
}

/**
 * Plan items for a collection. `blockedReason` says why an entry cannot be obtained (null = available).
 * A collection may hold several files of one mod page. A listed file that is installed is kept; otherwise
 * the first listed file of a mod replaces the installed main file when that file is not listed
 * (an update), and the others install next to it. Every item says whether its mod ends up switched
 * on, and how that differs from now. Installed mods the collection does not list become `unlisted`
 * items: switched off, and removed only when the user asks.
 */
export function buildPlanItems(
    entries: readonly ListEntry[],
    installed: readonly ModRecord[],
    blockedReason: (entry: ListEntry) => string | null,
    names: ReadonlyMap<string, { name?: string; version?: string }> = new Map(),
    options: PlanOptions = {},
): CollectionPlanItem[] {
    const nexusRecords = installed.filter((r) => r.nexus);
    const sameFile = (entry: ListEntry) => (entry.fileId === null ? undefined : nexusRecords.find((r) => r.nexus?.modId === entry.modId && r.nexus.fileId === entry.fileId));
    const claimed = new Set<string>();
    // Files already installed keep their records first, so an update never takes one of them.
    for (const entry of entries) {
        const record = sameFile(entry);
        if (record) claimed.add(record.key);
    }
    const switchOf = (now: boolean | null, wanted: boolean): CollectionPlanItem['switch'] => (now === wanted ? null : now === null ? (wanted ? null : 'off') : wanted ? 'on' : 'off');
    const items: CollectionPlanItem[] = [];
    for (const entry of entries) {
        const wanted = entry.enabled !== false;
        const same = sameFile(entry);
        const main = nexusKey(entry.modId);
        const current = same ?? (claimed.has(main) ? undefined : nexusRecords.find((r) => r.key === main));
        // The installed file of the page stands for the listed one (see PlanOptions.follow), always when no file is listed.
        const kept = same ?? (current && (options.follow || entry.fileId === null) ? current : undefined);
        const extra = names.get(`${entry.modId}:${entry.fileId}`);
        const name = entry.name ?? extra?.name ?? current?.name ?? `Mod ${entry.modId}`;
        if (kept) {
            claimed.add(kept.key);
            items.push({ nexus: kept.nexus, modKey: kept.key, name, version: (same ? entry.version : undefined) ?? (kept.version || null), action: 'keep', enabled: wanted, switch: switchOf(kept.enabled, wanted), blocked: null });
            continue;
        }
        if (!current && !wanted && options.follow) continue;
        if (entry.fileId === null) {
            claimed.add(main);
            if (wanted) items.push({ nexus: null, modKey: main, name, version: null, action: 'missing', enabled: true, switch: null, blocked: null });
            continue;
        }
        const modKey = claimed.has(main) ? nexusKey(entry.modId, entry.fileId) : main;
        claimed.add(modKey);
        items.push({
            nexus: { modId: entry.modId, fileId: entry.fileId },
            modKey,
            name,
            version: entry.version ?? extra?.version ?? null,
            action: current ? 'update' : 'install',
            enabled: wanted,
            switch: switchOf(current ? current.enabled : null, wanted),
            blocked: blockedReason(entry),
        });
    }
    for (const entry of options.local ?? []) {
        const record = claimed.has(entry.modKey) ? undefined : installed.find((r) => r.key === entry.modKey);
        if (record) {
            claimed.add(record.key);
            items.push({ nexus: record.nexus, modKey: record.key, name: record.name, version: record.version || null, action: 'keep', enabled: entry.enabled, switch: switchOf(record.enabled, entry.enabled), blocked: null });
        } else if (entry.enabled && !claimed.has(entry.modKey)) {
            claimed.add(entry.modKey);
            items.push({ nexus: null, modKey: entry.modKey, name: entry.name ?? entry.modKey, version: null, action: 'missing', enabled: true, switch: null, blocked: null });
        }
    }
    for (const record of installed) {
        if (claimed.has(record.key)) continue;
        items.push({ nexus: record.nexus, modKey: record.key, name: record.name, version: record.version || null, action: 'unlisted', enabled: false, switch: record.enabled ? 'off' : null, blocked: null });
    }
    return items;
}

export function canApply(items: readonly CollectionPlanItem[]): boolean {
    return !items.some((i) => (i.action === 'install' || i.action === 'update') && i.blocked !== null);
}

/** Applying needs the preview: something is downloaded or installed (a mod, or a missing loader). */
export function needsPreview(plan: Pick<CollectionPlan, 'items' | 'loaders'>): boolean {
    return plan.items.some((i) => i.action === 'install' || i.action === 'update') || plan.loaders.some((l) => l.state === 'install');
}

export interface StoredPlan {
    plan: CollectionPlan;
    entries: ListEntry[];
    /** A collection that came from outside the app: kept among the game's collections once the plan is applied. */
    keep: Collection | null;
    expiresAt: number;
    /**
     * Set while the preview waits for files the user downloads from the mod pages (see downloads.ts):
     * each file by `<modId>:<fileId>`, and what keeps the downloaded ones in the cache meanwhile.
     */
    watch: { files: Map<string, PlanDownloads['files'][number]['state']>; releases: (() => void)[] } | null;
    /** The game's Nexus Mods domain: a link for one of the watched files is known by it. */
    gameSlug: string | null;
}

export interface NewPlan {
    gameId: string;
    title: string;
    info?: CollectionInfo | null;
    loaders?: CollectionPlanLoader[];
    items: CollectionPlanItem[];
    entries: ListEntry[];
    keep?: Collection | null;
    nexus?: CollectionPlanNexus | null;
    gameSlug?: string | null;
}

/** Plans live in memory for a while so the renderer can show them before applying. */
export class PlanStore {
    private readonly plans = new Map<string, StoredPlan>();

    constructor(
        private readonly ttlMs = 30 * 60_000,
        private readonly now: () => number = Date.now,
    ) {}

    create(args: NewPlan): CollectionPlan {
        this.prune();
        const plan: CollectionPlan = { planId: randomUUID(), gameId: args.gameId, title: args.title, info: args.info ?? null, loaders: args.loaders ?? [], items: args.items, canApply: canApply(args.items) };
        if (args.nexus) plan.nexus = args.nexus;
        this.plans.set(plan.planId, { plan, entries: args.entries, keep: args.keep ?? null, expiresAt: this.now() + this.ttlMs, watch: null, gameSlug: args.gameSlug ?? null });
        return plan;
    }

    get(planId: string): StoredPlan {
        this.prune();
        const stored = this.plans.get(planId);
        if (!stored) throw new AppError('NOT_FOUND', 'This collection preview has expired. Load the collection again.');
        return stored;
    }

    /** Plans are single use: dropped once applying starts. */
    delete(planId: string): void {
        this.unwatch(planId);
        this.plans.delete(planId);
    }

    /** The plan is still being looked at (a download for it arrived): it lives its full time from now. */
    touch(planId: string): void {
        const stored = this.plans.get(planId);
        if (stored) stored.expiresAt = this.now() + this.ttlMs;
    }

    /** The plans waiting for downloads from the mod pages. */
    watched(): StoredPlan[] {
        this.prune();
        return [...this.plans.values()].filter((stored) => stored.watch !== null);
    }

    /** Stops waiting for a plan's downloads; what was downloaded stays in the cache, no longer held there. */
    unwatch(planId: string): void {
        const stored = this.plans.get(planId);
        if (!stored?.watch) return;
        for (const release of stored.watch.releases) release();
        stored.watch = null;
    }

    private prune(): void {
        const now = this.now();
        for (const [planId, stored] of this.plans) if (stored.expiresAt <= now) this.delete(planId);
    }
}
