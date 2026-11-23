/** Mod list files (export/import) and the plans built from them. Pure apart from the in-memory store. */
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { AppError } from '@shared/errors';
import type { ModListFile, ModListPlan, ModListPlanItem } from '@shared/types';
import type { ModRecord } from './manifest';

export interface ListEntry {
    modId: number;
    fileId: number;
    name?: string;
    version?: string;
    /** Archive name from the old list format, used to find archives cached by the old app. */
    fileName?: string;
}

const MAX_ENTRIES = 1000;
const id = z.coerce.number().int().positive().max(2_147_483_647);

const modListFileSchema = z.object({
    format: z.literal('ue-mod-hub.modlist'),
    version: z.literal(1),
    gameKey: z.string().min(1).max(80),
    mods: z
        .array(
            z.object({
                modId: id,
                fileId: id,
                name: z.string().max(200).optional(),
                version: z.string().max(100).optional(),
            }),
        )
        .max(MAX_ENTRIES),
});

/** The old app's export: an array of { name, mod_id, author, version, file_id, file_name }. */
const legacyListSchema = z
    .array(
        z.looseObject({
            mod_id: id,
            file_id: id,
            name: z.string().max(200).optional(),
            version: z.union([z.string(), z.number()]).optional(),
            file_name: z.string().max(260).optional(),
        }),
    )
    .min(1)
    .max(MAX_ENTRIES);

export interface ParsedModList {
    /** Null for the old format, which did not record the game. */
    gameKey: string | null;
    entries: ListEntry[];
}

function dedupe(entries: ListEntry[]): ListEntry[] {
    const seen = new Set<number>();
    return entries.filter((e) => (seen.has(e.modId) ? false : (seen.add(e.modId), true)));
}

export function parseModList(text: string): ParsedModList {
    let value: unknown;
    try {
        value = JSON.parse(text.replace(/^﻿/, ''));
    } catch {
        throw new AppError('INVALID_ARGS', 'The mod list is not valid JSON');
    }
    const current = modListFileSchema.safeParse(value);
    if (current.success) {
        return { gameKey: current.data.gameKey, entries: dedupe(current.data.mods.map((m) => ({ ...m }))) };
    }
    const legacy = legacyListSchema.safeParse(value);
    if (legacy.success) {
        return {
            gameKey: null,
            entries: dedupe(
                legacy.data.map((m) => ({
                    modId: m.mod_id,
                    fileId: m.file_id,
                    name: m.name,
                    version: m.version === undefined ? undefined : String(m.version),
                    fileName: m.file_name,
                })),
            ),
        };
    }
    throw new AppError('INVALID_ARGS', 'This is not a mod list exported by UE Mod Hub');
}

export function buildModListFile(gameKey: string, records: readonly ModRecord[]): ModListFile {
    return {
        format: 'ue-mod-hub.modlist',
        version: 1,
        gameKey,
        mods: records
            .filter((r) => r.enabled && r.nexus)
            .map((r) => ({ modId: r.nexus?.modId ?? 0, fileId: r.nexus?.fileId ?? 0, name: r.name, version: r.version })),
    };
}

/**
 * Plan items for a list. `blockedReason` says why an entry cannot be obtained (null = available).
 * Installed Nexus mods missing from the list become `remove` items.
 */
export function buildPlanItems(
    entries: readonly ListEntry[],
    installed: readonly ModRecord[],
    blockedReason: (entry: ListEntry) => string | null,
    names: ReadonlyMap<number, { name?: string; version?: string }> = new Map(),
): ModListPlanItem[] {
    const byModId = new Map(installed.filter((r) => r.nexus).map((r) => [r.nexus?.modId ?? 0, r]));
    const listed = new Set(entries.map((e) => e.modId));
    const items: ModListPlanItem[] = entries.map((entry) => {
        const current = byModId.get(entry.modId);
        const action: ModListPlanItem['action'] = !current ? 'install' : current.nexus?.fileId === entry.fileId ? 'keep' : 'update';
        const extra = names.get(entry.modId);
        return {
            modId: entry.modId,
            fileId: entry.fileId,
            name: entry.name ?? extra?.name ?? current?.name ?? `Mod ${entry.modId}`,
            version: entry.version ?? extra?.version ?? null,
            action,
            blocked: action === 'keep' ? null : blockedReason(entry),
        };
    });
    for (const record of installed) {
        const modId = record.nexus?.modId;
        if (modId === undefined || listed.has(modId)) continue;
        items.push({ modId, fileId: record.nexus?.fileId ?? 0, name: record.name, version: record.version || null, action: 'remove', blocked: null });
    }
    return items;
}

export function canApply(items: readonly ModListPlanItem[]): boolean {
    return !items.some((i) => (i.action === 'install' || i.action === 'update') && i.blocked !== null);
}

export interface StoredPlan {
    plan: ModListPlan;
    entries: ListEntry[];
    expiresAt: number;
}

/** Plans live in memory for a while so the renderer can show them before applying. */
export class PlanStore {
    private readonly plans = new Map<string, StoredPlan>();

    constructor(
        private readonly ttlMs = 30 * 60_000,
        private readonly now: () => number = Date.now,
    ) {}

    create(args: { gameId: string; title: string; items: ModListPlanItem[]; entries: ListEntry[] }): ModListPlan {
        this.prune();
        const plan: ModListPlan = { planId: randomUUID(), gameId: args.gameId, title: args.title, items: args.items, canApply: canApply(args.items) };
        this.plans.set(plan.planId, { plan, entries: args.entries, expiresAt: this.now() + this.ttlMs });
        return plan;
    }

    get(planId: string): StoredPlan {
        this.prune();
        const stored = this.plans.get(planId);
        if (!stored) throw new AppError('NOT_FOUND', 'This mod list preview has expired. Load the list again.');
        return stored;
    }

    /** Plans are single use: dropped once applying starts. */
    delete(planId: string): void {
        this.plans.delete(planId);
    }

    private prune(): void {
        const now = this.now();
        for (const [planId, stored] of this.plans) if (stored.expiresAt <= now) this.plans.delete(planId);
    }
}
