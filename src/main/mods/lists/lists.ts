/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/lists/lists.ts
*
* Plans and applies collections: one path for a collection saved in the app, a collection file and
* the older mod lists.
*
* Planning changes nothing. Applying is a job when anything is downloaded or installed (and for
* every previewed plan); switching to a saved collection whose mods are all installed only turns
* mods on and off, at once.
*
*/
import { AppError } from '@shared/errors';
import { cleanVersion } from '@shared/text';
import type { CollectionLoader, CollectionPlan, CollectionPlanItem, CollectionPlanLoader, CollectionPlanNexus, CollectionSwitchOutcome, CollectionSwitchResult, JobRef } from '@shared/types';
import type { JobContext, ResolvedGame } from '../../core';
import type { ModsContext } from '../context';
import { loadManifest, removeMod } from '../installer';
import type { ModMetadata } from '../installer';
import { isExtraFileKey, nameFromFileName } from '../store/keys';
import { buildCollectionFile, parseCollection } from './collection';
import type { Collection, ListEntry } from './collection';
import { buildPlanItems, canApply, needsPreview } from './modlist';
import { shareableMods, toCollection } from './saved';
import type { SavedCollections } from './saved';
import { setManyEnabled } from '../operations';
import { installMeta } from '../installs';

/** Where a collection being planned came from. */
export interface PlanSource {
    /** The plan's title when the collection has no name of its own (a file name, "Pasted collection"). */
    label: string;
    /** It is one saved in the app: the installed file of a mod stands for the listed one (see PlanOptions.follow). */
    follow?: boolean;
    /** It came from outside the app: kept among the game's collections once the plan is applied. */
    keep?: boolean;
    /** Files (`<modId>:<fileId>`) the collection marks optional: the preview lets the user leave them out. */
    optional?: ReadonlySet<string>;
    /** It is a collection from Nexus Mods: where it is from and what of it is not carried over, for the preview. */
    nexus?: CollectionPlanNexus;
}

const isWork = (item: CollectionPlanItem): boolean => item.action === 'install' || item.action === 'update';
const sameVersion = (a: string, b: string): boolean => cleanVersion(a).toLowerCase() === cleanVersion(b).toLowerCase();

/**
 * The collection's loaders against the game: installed (in the same or another version), missing
 * and installable, missing and only obtainable through a Nexus link, or not offered for the game.
 * A version that is not known on either side counts as the same.
 */
async function planLoaders(m: ModsContext, game: ResolvedGame, loaders: readonly CollectionLoader[]): Promise<CollectionPlanLoader[]> {
    if (loaders.length === 0) return [];
    const statuses = await m.core.modloader.status(game).catch(() => []);
    return loaders.map((loader) => {
        const status = statuses.find((s) => s.kind === loader.kind);
        const base = { kind: loader.kind, version: loader.version, installedVersion: status?.installedVersion ?? null };
        if (status?.state === 'installed') {
            const differs = loader.version !== null && status.installedVersion !== null && !sameVersion(loader.version, status.installedVersion);
            return { ...base, state: differs ? 'different' : 'same' };
        }
        if (!status || status.unlisted) return { ...base, state: 'unsupported' };
        return { ...base, state: status.needsNexusLink ? 'needsLink' : 'install' };
    });
}

/** Why each file that would be downloaded cannot be (null: it can), and what Nexus calls it. */
async function checkFiles(m: ModsContext, game: ResolvedGame, entries: readonly ListEntry[], items: CollectionPlanItem[]): Promise<void> {
    const slug = game.nexusSlug;
    const state = m.core.nexus.state();
    for (const item of items) {
        const nexus = item.nexus;
        if (!isWork(item) || !nexus) continue;
        const entry = entries.find((e) => e.modId === nexus.modId && e.fileId === nexus.fileId);
        if (slug && (await m.cache.findNexus(slug, nexus.modId, nexus.fileId, entry?.fileName))) continue;
        if (!slug) item.blocked = `${game.name} has no Nexus Mods page`;
        else if (!state.hasKey) item.blocked = 'Add your Nexus Mods API key to download this mod';
        else if (!state.account?.isPremium) {
            item.blocked = 'Needs Nexus Mods Premium, or download it with "Mod manager download" on the mod page';
            // The preview offers the mod's page and takes the download from there (downloads.ts).
            item.manual = true;
        }
        else {
            try {
                const file = (await m.core.nexus.getFiles(slug, nexus.modId)).find((f) => f.fileId === nexus.fileId);
                if (file) {
                    if (!entry?.name) item.name = file.name || item.name;
                    item.version = entry?.version ?? (file.version || item.version);
                } else item.blocked = 'This file is no longer available on Nexus Mods';
            } catch (error) {
                item.blocked = AppError.from(error).message;
            }
        }
    }
}

/**
 * Works out what applying a collection to the game would do, and keeps the plan for `applyModPlan`.
 * Nothing changes on disk. The one way in for every collection, wherever its mods were read from.
 */
export async function planCollection(m: ModsContext, gameId: string, collection: Collection, source: PlanSource): Promise<CollectionPlan> {
    const { game, ctx } = await m.resolveGame(gameId);
    if (collection.gameKey !== null && collection.gameKey !== game.gameKey) {
        throw new AppError('INVALID_ARGS', `This collection is for a different game (${collection.gameKey})`);
    }
    const manifest = await loadManifest(ctx);
    const items = buildPlanItems(collection.mods, manifest.mods, () => null, undefined, { follow: source.follow, local: collection.local });
    await checkFiles(m, game, collection.mods, items);
    for (const item of items) if (item.nexus && source.optional?.has(`${item.nexus.modId}:${item.nexus.fileId}`)) item.optional = true;
    const loaders = await planLoaders(m, game, collection.loaders);
    return m.plans.create({
        gameId,
        title: collection.info?.name ?? source.label,
        info: collection.info,
        loaders,
        items,
        entries: [...collection.mods],
        keep: source.keep ? collection : null,
        nexus: source.nexus ?? null,
        gameSlug: game.nexusSlug,
    });
}

export async function planFromText(m: ModsContext, gameId: string, text: string, label: string): Promise<CollectionPlan> {
    return planCollection(m, gameId, parseCollection(text), { label, keep: true });
}

/** A saved collection as the text of a collection file. Throws INVALID_ARGS when none of its mods can go in one. */
export async function exportCollection(m: ModsContext, saved: SavedCollections, gameId: string, name: string): Promise<{ json: string; name: string }> {
    const stored = await saved.get(gameId, name);
    const { game, ctx } = await m.resolveGame(gameId);
    const mods = shareableMods(stored, (await loadManifest(ctx)).mods);
    if (mods.length === 0) throw new AppError('INVALID_ARGS', 'This collection has no mods from Nexus Mods to share.');
    const file = buildCollectionFile(game.gameKey, { ...toCollection(game.gameKey, stored), mods });
    return { json: `${JSON.stringify(file, null, 2)}\n`, name: stored.name };
}

const NO_CHANGE = { changed: [] as string[], failed: [] as string[], error: null as AppError | null };

/**
 * Turns mods on and off as the plan's items say: off first (so a mod the collection wants never
 * clashes with one it does not), then on. Only mods the plan lists are touched, and only those
 * that are installed. With `removeUnlisted` the unlisted Nexus mods are left to the removal.
 */
async function applySwitches(m: ModsContext, gameId: string, items: readonly CollectionPlanItem[], removeUnlisted: boolean, job?: JobContext) {
    const settled = items.filter((i) => i.action !== 'missing' && !(isWork(i) && i.blocked !== null) && !(removeUnlisted && i.action === 'unlisted' && i.nexus));
    const off = settled.filter((i) => !i.enabled).map((i) => i.modKey);
    const on = settled.filter((i) => i.enabled).map((i) => i.modKey);
    job?.throwIfCancelled();
    const disabled = off.length > 0 ? await setManyEnabled(m, gameId, false, off) : NO_CHANGE;
    job?.throwIfCancelled();
    const enabled = on.length > 0 ? await setManyEnabled(m, gameId, true, on) : NO_CHANGE;
    return { disabled, enabled };
}

/**
 * Switches to a saved collection. When every mod it switches on is installed (and no loader has to
 * be installed) the mods are turned on and off right away: nothing is downloaded or removed.
 * Otherwise nothing changes and the plan comes back, to be looked at and applied as a job.
 */
export async function switchCollection(m: ModsContext, saved: SavedCollections, gameId: string, name: string): Promise<CollectionSwitchOutcome> {
    const stored = await saved.get(gameId, name);
    const { game } = await m.resolveGame(gameId);
    const plan = await planCollection(m, gameId, toCollection(game.gameKey, stored), { label: stored.name, follow: true });
    if (needsPreview(plan)) return { plan };
    m.plans.delete(plan.planId);
    const { disabled, enabled } = await applySwitches(m, gameId, plan.items, false);
    const nameOf = (key: string): string => plan.items.find((i) => i.modKey === key)?.name ?? key;
    const switched: CollectionSwitchResult = {
        switchedOn: enabled.changed.length,
        switchedOff: disabled.changed.length,
        failed: [...disabled.failed, ...enabled.failed].map(nameOf),
        missing: plan.items.filter((i) => i.action === 'missing').length,
        error: (disabled.error ?? enabled.error)?.message ?? null,
    };
    return { switched };
}

export interface ApplyPlanArgs {
    planId: string;
    removeUnlisted: boolean;
    skipBlocked?: boolean;
    /** Leave out the mods the collection marks optional that are not installed as it lists them. */
    skipOptional?: boolean;
}

/** The job's progress between `start` and `end` for one step of it. */
function stepOf(job: JobContext, start: number, end: number): JobContext {
    return {
        jobId: job.jobId,
        signal: job.signal,
        progress: (fraction, detail) => job.progress(fraction === null ? null : start + (end - start) * Math.min(1, Math.max(0, fraction)), detail),
        log: (text, level) => job.log(text, level),
        notice: (text) => job.notice(text),
        ask: (question) => job.ask(question),
        throwIfCancelled: () => job.throwIfCancelled(),
    };
}

/**
 * Downloads every archive first; only when all are available does it install a missing mod loader,
 * install / update the mods, switch every listed mod on or off and (optionally) remove unlisted
 * mods. A failed download changes nothing on disk, and so does a mod loader that fails to install.
 */
export function applyModPlan(m: ModsContext, saved: SavedCollections, args: ApplyPlanArgs): JobRef {
    const stored = m.plans.get(args.planId);
    const { entries } = stored;
    // Optional mods the user left out are neither installed nor remembered as part of the collection.
    const left = args.skipOptional ? stored.plan.items.filter((i) => i.optional && isWork(i)) : [];
    const isLeft = (modId: number, fileId: number | null): boolean => left.some((i) => i.nexus?.modId === modId && i.nexus.fileId === fileId);
    const plan: CollectionPlan = left.length > 0 ? { ...stored.plan, items: stored.plan.items.filter((i) => !left.includes(i)) } : stored.plan;
    const keep = stored.keep && left.length > 0 ? { ...stored.keep, mods: stored.keep.mods.filter((mod) => !isLeft(mod.modId, mod.fileId)) } : stored.keep;
    if (!canApply(plan.items) && !args.skipBlocked) {
        throw new AppError('INVALID_ARGS', 'Some mods in this collection cannot be downloaded. Apply the rest anyway, or fix the blocked ones first.');
    }
    // Files the user downloaded for this plan stay held in the cache until the job has them installed.
    const held = stored.watch?.releases ?? [];
    stored.watch = null;
    m.plans.delete(args.planId);
    const gameId = plan.gameId;

    // The files this job downloads and installs, so their cards show it.
    const files = plan.items.flatMap((i) => (isWork(i) && i.blocked === null && i.nexus ? [i.nexus] : []));
    const loaders = plan.loaders.filter((l) => l.state === 'install');
    return m.startJob({ kind: 'modlist', subject: { kind: 'modList', gameId, files }, title: `Apply collection: ${plan.title}`, gameId }, async (job) => {
        if (keep) {
            // Before anything else: whatever happens to this run, the collection is there to switch to again.
            const name = await saved.keep(gameId, keep, plan.title).catch((error: unknown) => {
                job.log(`Could not save the collection: ${AppError.from(error).message}`, 'warn');
                return undefined;
            });
            if (name) job.log(`Saved to this game's collections as "${name}"`);
            else if (name === null) job.log('Not saved to this game’s collections: there is no room for another', 'warn');
        }
        // Every archive stays pinned until the collection is applied, so cache clean-up can't remove one
        // that is downloaded but not yet recorded in a manifest.
        const releases: (() => void)[] = [...held];
        // The parts of the job's progress: downloads, mod loaders, installs, then switching and removing.
        const loadersEnd = loaders.length > 0 ? 0.6 : 0.5;
        try {
            const ready = await obtainArchives(m, plan, entries, job, releases);
            for (const [index, loader] of loaders.entries()) {
                job.throwIfCancelled();
                const start = 0.5 + ((loadersEnd - 0.5) * index) / loaders.length;
                await m.core.modloader.installWithin(gameId, loader.kind, stepOf(job, start, start + (loadersEnd - 0.5) / loaders.length));
            }
            const failures = await applyReady(m, plan, ready, args.removeUnlisted, job, loadersEnd);
            const first = failures[0];
            if (first) {
                const names = failures.map((f) => f.name).join(', ');
                throw new AppError(first.error.code, `${failures.length} mod(s) could not be applied (${names}): ${first.error.message}`);
            }
        } finally {
            for (const release of releases) release();
        }
    });
}

interface ReadyArchive {
    meta: ModMetadata;
    absPath: string;
}

/** Phase 1: obtain every archive (pinned; their releases are pushed to `releases`). */
async function obtainArchives(m: ModsContext, plan: CollectionPlan, entries: readonly ListEntry[], job: JobContext, releases: (() => void)[]): Promise<ReadyArchive[]> {
    const { game } = await m.resolveGame(plan.gameId);
    const slug = game.nexusSlug;
    const work = plan.items.flatMap((item) => (isWork(item) && item.blocked === null && item.nexus ? [{ item, nexus: item.nexus }] : []));
    if (work.length > 0 && !slug) throw new AppError('UNSUPPORTED', `${game.name} has no Nexus Mods page`);
    const ready: ReadyArchive[] = [];
    for (const [index, { item, nexus }] of work.entries()) {
        job.throwIfCancelled();
        const nexusSlug = slug as string;
        const entry = entries.find((e) => e.modId === nexus.modId && e.fileId === nexus.fileId);
        job.progress((0.5 * index) / work.length, `Downloading ${index + 1} / ${work.length}: ${item.name}`);
        let archive = await m.cache.findNexus(nexusSlug, nexus.modId, nexus.fileId, entry?.fileName);
        if (archive) releases.push(m.cache.pin(archive.ref));
        let version = item.version ?? '';
        if (!archive) {
            const file = (await m.core.nexus.getFiles(nexusSlug, nexus.modId)).find((f) => f.fileId === nexus.fileId);
            if (!file) throw new AppError('MOD_NOT_FOUND', `"${item.name}": this file is no longer available on Nexus Mods`);
            version = file.version || version;
            const pinned = await m.cache.ensureNexus({
                gameKey: game.gameKey,
                nexusSlug,
                modId: nexus.modId,
                fileId: nexus.fileId,
                fileName: file.fileName,
                signal: job.signal,
            });
            releases.push(pinned.release);
            archive = pinned;
        }
        const mod = await m.core.nexus.getMod(nexusSlug, nexus.modId).catch(() => null);
        ready.push({
            absPath: archive.absPath,
            meta: {
                key: item.modKey,
                source: 'nexus',
                // A file kept next to the main one keeps the name it was listed under (mod and file).
                name: (isExtraFileKey(item.modKey) ? item.name : mod?.name) || item.name || nameFromFileName(archive.fileName, nexus.modId),
                version,
                nexus: { modId: nexus.modId, fileId: nexus.fileId },
                archive: { ref: archive.ref, fileName: archive.fileName },
                pictureUrl: mod?.pictureUrl ?? null,
                summary: mod?.summary ?? null,
                requestedTarget: 'auto',
            },
        });
        job.log(`Ready: ${item.name}`);
    }
    return ready;
}

/** The later phases: install / update, switch every listed mod on or off, then remove unlisted ones when asked. Returns the failures. */
async function applyReady(
    m: ModsContext,
    plan: CollectionPlan,
    ready: readonly ReadyArchive[],
    removeUnlisted: boolean,
    job: JobContext,
    from: number,
): Promise<{ name: string; error: AppError }[]> {
    const gameId = plan.gameId;
    const failures: { name: string; error: AppError }[] = [];
    const share = (0.9 - from) / Math.max(1, ready.length);
    for (const [index, { meta, absPath }] of ready.entries()) {
        job.throwIfCancelled();
        const start = from + share * index;
        try {
            await installMeta(m, gameId, absPath, meta, job, [start, start + share]);
        } catch (error) {
            const appError = AppError.from(error);
            if (appError.code === 'CANCELLED') throw appError;
            job.log(`Failed: ${meta.name}: ${appError.message}`, 'error');
            failures.push({ name: meta.name, error: appError });
        }
    }
    const nameOf = (key: string): string => plan.items.find((i) => i.modKey === key)?.name ?? key;
    try {
        job.progress(0.9, 'Switching mods on and off');
        const { disabled, enabled } = await applySwitches(m, gameId, plan.items, removeUnlisted, job);
        for (const key of disabled.changed) job.log(`Switched off ${nameOf(key)}`);
        for (const key of enabled.changed) job.log(`Switched on ${nameOf(key)}`);
        for (const result of [disabled, enabled]) {
            const error = result.error;
            if (error) for (const key of result.failed) failures.push({ name: nameOf(key), error });
        }

        const unlisted = removeUnlisted ? plan.items.filter((i) => i.action === 'unlisted' && i.nexus) : [];
        if (unlisted.length === 0) return failures;
        job.throwIfCancelled();
        job.progress(0.95, 'Removing mods that are not in the collection');
        await m.locked(gameId, async () => {
            const { ctx } = await m.resolveGame(gameId);
            for (const item of unlisted) {
                try {
                    const { kept } = await removeMod(ctx, item.modKey, 'uninstall');
                    job.log(`Removed ${item.name}`);
                    for (const file of kept) job.log(`Kept ${file.path}: ${file.reason}`, 'warn');
                } catch (error) {
                    const appError = AppError.from(error);
                    if (appError.code !== 'MOD_NOT_FOUND') failures.push({ name: item.name, error: appError });
                }
            }
        });
    } finally {
        m.changed(gameId);
    }
    return failures;
}
