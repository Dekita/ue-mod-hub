/** Mod lists: export, planning (json / file / server) and applying a plan. */
import { AppError } from '@shared/errors';
import type { JobRef, ModListPlan } from '@shared/types';
import type { ModsContext } from './context';
import { loadManifest, removeMod } from './installer';
import type { ModMetadata } from './installer';
import { nameFromFileName, nexusKey } from './keys';
import { buildModListFile, buildPlanItems, parseModList } from './modlist';
import type { ListEntry } from './modlist';
import { installMeta, metadataOf } from './operations';

export async function exportModList(m: ModsContext, gameId: string): Promise<{ json: string }> {
    const { game, ctx } = await m.resolveGame(gameId);
    const manifest = await loadManifest(ctx);
    return { json: `${JSON.stringify(buildModListFile(game.gameKey, manifest.mods), null, 2)}\n` };
}

export async function planEntries(m: ModsContext, gameId: string, title: string, entries: readonly ListEntry[]): Promise<ModListPlan> {
    const { game, ctx } = await m.resolveGame(gameId);
    const manifest = await loadManifest(ctx);
    const slug = game.nexusSlug;
    const state = m.core.nexus.state();
    const reasons = new Map<number, string | null>();
    const names = new Map<number, { name?: string; version?: string }>();

    for (const entry of entries) {
        const installed = manifest.mods.find((r) => r.nexus?.modId === entry.modId);
        if (installed?.nexus?.fileId === entry.fileId) continue;
        if (slug && (await m.cache.findNexus(slug, entry.modId, entry.fileId, entry.fileName))) {
            reasons.set(entry.modId, null);
            continue;
        }
        if (!slug) reasons.set(entry.modId, `${game.name} has no Nexus Mods page`);
        else if (!state.hasKey) reasons.set(entry.modId, 'Add your Nexus Mods API key to download this mod');
        else if (!state.account?.isPremium) reasons.set(entry.modId, 'Needs Nexus Mods Premium, or download it with "Mod manager download" on the mod page');
        else {
            try {
                const file = (await m.core.nexus.getFiles(slug, entry.modId)).find((f) => f.fileId === entry.fileId);
                if (file) names.set(entry.modId, { name: entry.name ?? file.name, version: entry.version ?? file.version });
                reasons.set(entry.modId, file ? null : 'This file is no longer available on Nexus Mods');
            } catch (error) {
                reasons.set(entry.modId, AppError.from(error).message);
            }
        }
    }

    const items = buildPlanItems(entries, manifest.mods, (entry) => reasons.get(entry.modId) ?? null, names);
    return m.plans.create({ gameId, title, items, entries: [...entries] });
}

function assertSameGame(listGameKey: string | null, gameKey: string): void {
    if (listGameKey !== null && listGameKey !== gameKey) {
        throw new AppError('INVALID_ARGS', `This mod list is for a different game (${listGameKey})`);
    }
}

export async function planFromText(m: ModsContext, gameId: string, text: string, title: string): Promise<ModListPlan> {
    const parsed = parseModList(text);
    const { game } = await m.resolveGame(gameId);
    assertSameGame(parsed.gameKey, game.gameKey);
    return planEntries(m, gameId, title, parsed.entries);
}

export async function planFromServer(m: ModsContext, gameId: string, serverId: string, includeOptional: boolean): Promise<ModListPlan> {
    const { game } = await m.resolveGame(gameId);
    const server = await m.core.servers.modEntries(serverId, includeOptional);
    assertSameGame(server.gameKey, game.gameKey);
    return planEntries(m, gameId, server.title, server.entries);
}

export interface ApplyPlanArgs {
    planId: string;
    removeUnlisted: boolean;
    skipBlocked?: boolean;
}

/**
 * Downloads every archive first; only when all are available does it install/update, then
 * (optionally) removes unlisted mods. A failed download changes nothing on disk.
 */
export function applyModPlan(m: ModsContext, args: ApplyPlanArgs): JobRef {
    const stored = m.plans.get(args.planId);
    const { plan, entries } = stored;
    if (!plan.canApply && !args.skipBlocked) {
        throw new AppError('INVALID_ARGS', 'Some mods in this list cannot be downloaded. Apply the rest anyway, or fix the blocked ones first.');
    }
    m.plans.delete(args.planId);
    const gameId = plan.gameId;

    return m.startJob({ kind: 'modlist', title: `Apply mod list: ${plan.title}`, gameId }, async (job) => {
        const { game } = await m.resolveGame(gameId);
        const slug = game.nexusSlug;
        const work = plan.items.filter((i) => (i.action === 'install' || i.action === 'update') && i.blocked === null);
        if (work.length > 0 && !slug) throw new AppError('UNSUPPORTED', `${game.name} has no Nexus Mods page`);

        // Phase 1: obtain every archive. Nothing on disk changes until all of them are here.
        const ready: { meta: ModMetadata; absPath: string }[] = [];
        for (const [index, item] of work.entries()) {
            job.throwIfCancelled();
            const nexusSlug = slug as string;
            const entry = entries.find((e) => e.modId === item.modId);
            job.progress((0.5 * index) / work.length, `Downloading ${index + 1} / ${work.length}: ${item.name}`);
            let archive = await m.cache.findNexus(nexusSlug, item.modId, item.fileId, entry?.fileName);
            let version = item.version ?? '';
            if (!archive) {
                const file = (await m.core.nexus.getFiles(nexusSlug, item.modId)).find((f) => f.fileId === item.fileId);
                if (!file) throw new AppError('MOD_NOT_FOUND', `"${item.name}": this file is no longer available on Nexus Mods`);
                version = file.version || version;
                archive = await m.cache.ensureNexus({
                    gameKey: game.gameKey,
                    nexusSlug,
                    modId: item.modId,
                    fileId: item.fileId,
                    fileName: file.fileName,
                    signal: job.signal,
                });
            }
            const mod = await m.core.nexus.getMod(nexusSlug, item.modId).catch(() => null);
            ready.push({
                absPath: archive.absPath,
                meta: {
                    key: nexusKey(item.modId),
                    source: 'nexus',
                    name: mod?.name ?? (item.name || nameFromFileName(archive.fileName, item.modId)),
                    version,
                    nexus: { modId: item.modId, fileId: item.fileId },
                    archive: { ref: archive.ref, fileName: archive.fileName },
                    pictureUrl: mod?.pictureUrl ?? null,
                    summary: mod?.summary ?? null,
                    requestedTarget: 'auto',
                },
            });
            job.log(`Ready: ${item.name}`);
        }

        // Phase 2: install / update, then re-enable kept mods that were disabled.
        const failures: { name: string; error: AppError }[] = [];
        for (const [index, { meta, absPath }] of ready.entries()) {
            job.throwIfCancelled();
            const start = 0.5 + (0.4 * index) / Math.max(1, ready.length);
            try {
                await installMeta(m, gameId, absPath, meta, job, [start, start + 0.4 / ready.length]);
            } catch (error) {
                const appError = AppError.from(error);
                if (appError.code === 'CANCELLED') throw appError;
                job.log(`Failed: ${meta.name}: ${appError.message}`, 'error');
                failures.push({ name: meta.name, error: appError });
            }
        }
        await m.locked(gameId, async () => {
            const { ctx } = await m.resolveGame(gameId);
            const manifest = await loadManifest(ctx);
            for (const item of plan.items.filter((i) => i.action === 'keep')) {
                const record = manifest.mods.find((r) => r.nexus?.modId === item.modId);
                if (!record || record.enabled || !record.archive) continue;
                try {
                    await m.installArchive(ctx, m.cache.absPath(record.archive.ref), metadataOf(record), job);
                } catch (error) {
                    failures.push({ name: record.name, error: AppError.from(error) });
                }
            }

            // Phase 3: remove what the list does not contain, only when asked to.
            if (!args.removeUnlisted) return;
            for (const item of plan.items.filter((i) => i.action === 'remove')) {
                try {
                    await removeMod(ctx, nexusKey(item.modId), 'uninstall');
                    job.log(`Removed ${item.name}`);
                } catch (error) {
                    const appError = AppError.from(error);
                    if (appError.code !== 'MOD_NOT_FOUND') failures.push({ name: item.name, error: appError });
                }
            }
        });
        m.changed(gameId);

        const first = failures[0];
        if (first) {
            const names = failures.map((f) => f.name).join(', ');
            throw new AppError(first.error.code, `${failures.length} mod(s) could not be applied (${names}): ${first.error.message}`);
        }
    });
}
