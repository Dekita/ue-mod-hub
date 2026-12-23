/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/operations.ts
* 
* Implements the mod operations on one installed set of mods: listing, enabling, uninstalling,
* verifying, repairing and checking for updates. Installs live in installs.ts.
* 
*/
import { AppError } from '@shared/errors';
import { cleanVersion } from '@shared/text';
import type { InstalledMod, JobRef, ModUpdate, VerifyReport } from '@shared/types';
import type { JobContext } from '../core';
import type { ModsContext } from './context';
import { lstatOrNull, resolveInside } from './fsutil';
import { hashFile } from '../base/fs';
import { loadManifest, parkComplete, removeMod, unparkMod } from './installer';
import type { ModMetadata } from './installer';
import type { ModRecord } from './store/manifest';
import type { GameContext } from './placement';
import { staleFolders } from './relocate';
import type { Manifest } from './store/manifest';
import { findFileUpdate, findUpdate } from './updates';
import { isExtraFileKey } from './store/keys';

export function toInstalledMod(record: ModRecord, archiveAvailable: boolean, parked = false): InstalledMod {
    return {
        key: record.key,
        source: record.source,
        name: record.name,
        version: cleanVersion(record.version),
        enabled: record.enabled,
        target: record.target,
        nexus: record.nexus,
        archiveName: record.archive?.fileName ?? '',
        archiveAvailable,
        parked,
        installedAt: record.installedAt,
        fileCount: record.files.length,
        gameBuild: record.gameBuild,
        files: record.files.map((f) => f.path),
        pictureUrl: record.pictureUrl,
        summary: record.summary,
    };
}

export const metadataOf = (record: ModRecord): ModMetadata => ({
    key: record.key,
    source: record.source,
    name: record.name,
    version: record.version,
    nexus: record.nexus,
    archive: record.archive,
    pictureUrl: record.pictureUrl,
    summary: record.summary,
    requestedTarget: record.requestedTarget,
    overwriteManaged: record.overwriteManaged,
});

async function findRecord(ctx: GameContext, key: string): Promise<ModRecord> {
    const record = (await loadManifest(ctx)).mods.find((m) => m.key === key);
    if (!record) throw new AppError('MOD_NOT_FOUND', 'That mod is not installed');
    return record;
}

/** Artwork/summary looked up for mods that have none recorded (imports from the old app). null = looked up, nothing found. */
/** Fetches missing artwork in the background (Nexus results are cached for a day) and announces it once. */
function lookUpArtwork(m: ModsContext, gameId: string, slug: string, modIds: number[]): void {
    if (modIds.length === 0 || m.artwork.lookups.has(gameId) || !m.core.nexus.state().hasKey) return;
    m.artwork.lookups.add(gameId);
    void (async () => {
        let found = false;
        for (const modId of modIds) {
            try {
                const mod = await m.core.nexus.getMod(slug, modId);
                m.artwork.found.set(`${slug}:${modId}`, { pictureUrl: mod.pictureUrl, summary: mod.summary || null });
                found ||= mod.pictureUrl !== null;
            } catch (error) {
                const code = AppError.from(error).code;
                // hidden/removed mods will never have artwork; anything else may work next time
                if (code === 'NOT_FOUND' || code === 'NEXUS_ERROR') m.artwork.found.set(`${slug}:${modId}`, null);
                else break;
            }
        }
        if (found) m.core.events.emit('mods.changed', { gameId });
    })()
        .catch((error: unknown) => m.log.warn(`artwork lookup failed for ${gameId}`, error))
        .finally(() => m.artwork.lookups.delete(gameId));
}

/** Per mods service: games with a move to the other UE4SS folder waiting for the lock, and games where one left files behind. */
const layoutHeals = new WeakMap<ModsContext, { running: Set<string>; stuck: Set<string> }>();

/**
 * When the mod list was read and its records name the mod folder UE4SS no longer uses (UE4SS was
 * updated across its change of layout, by the app or by hand): takes the game's lock once, in the
 * background, so the mods are moved now (see `locked` and relocate.ts) rather than at the next mod
 * operation. A game whose files could not all be moved is not tried again from here in this run of
 * the app; every mod operation still tries.
 */
function healLayout(m: ModsContext, gameId: string, ctx: GameContext, manifest: Manifest): void {
    const state = layoutHeals.get(m) ?? { running: new Set<string>(), stuck: new Set<string>() };
    layoutHeals.set(m, state);
    if (state.running.has(gameId) || state.stuck.has(gameId)) return;
    state.running.add(gameId);
    void (async () => {
        if (!(await staleFolders(ctx, manifest))) return;
        await m.locked(gameId, async () => undefined);
        const now = await m.resolveGame(gameId);
        if (await staleFolders(now.ctx, await loadManifest(now.ctx))) state.stuck.add(gameId);
    })()
        .catch((error: unknown) => m.log.warn(`could not move the mods of ${gameId} to the folder UE4SS uses`, error))
        .finally(() => state.running.delete(gameId));
}

export async function listMods(m: ModsContext, gameId: string): Promise<InstalledMod[]> {
    const { game, ctx } = await m.resolveGame(gameId);
    const manifest = await loadManifest(ctx);
    healLayout(m, gameId, ctx, manifest);
    const mods = await Promise.all(manifest.mods.map(async (r) => toInstalledMod(r, r.archive ? await m.cache.exists(r.archive.ref) : false, !r.enabled && (await parkComplete(ctx, r)))));
    const slug = game.nexusSlug;
    if (slug) {
        const missing: number[] = [];
        for (const mod of mods) {
            if (mod.pictureUrl || !mod.nexus) continue;
            const known = m.artwork.found.get(`${slug}:${mod.nexus.modId}`);
            if (known === undefined) missing.push(mod.nexus.modId);
            else if (known) {
                mod.pictureUrl = known.pictureUrl;
                mod.summary ??= known.summary;
            }
        }
        lookUpArtwork(m, gameId, slug, missing);
    }
    return mods.sort((a, b) => a.name.localeCompare(b.name));
}

export async function countMods(m: ModsContext, gameId: string): Promise<{ installed: number; enabled: number }> {
    const { ctx } = await m.resolveGame(gameId);
    const manifest = await loadManifest(ctx);
    healLayout(m, gameId, ctx, manifest);
    const { mods } = manifest;
    return { installed: mods.length, enabled: mods.filter((r) => r.enabled).length };
}

/** Re-installs a mod from its cached archive (caller holds the lock); the archive stays pinned while it is extracted. */
export async function reinstallFromCache(m: ModsContext, ctx: GameContext, record: ModRecord, job?: JobContext): Promise<void> {
    const archive = record.archive;
    if (!archive) throw missingArchive(record);
    await m.cache.withPin(archive.ref, async () => {
        if (!(await m.cache.exists(archive.ref))) throw missingArchive(record);
        await m.installArchive(ctx, m.cache.absPath(archive.ref), metadataOf(record), job);
    });
}

/**
 * Turns a disabled mod back on (caller holds the lock): from its park folder when its files are all
 * there, else by re-installing its cached archive.
 */
export async function enableRecord(m: ModsContext, ctx: GameContext, record: ModRecord, job?: JobContext): Promise<void> {
    if (await parkComplete(ctx, record)) {
        await unparkMod(ctx, record, job ? { signal: job.signal } : {});
        return;
    }
    await reinstallFromCache(m, ctx, record, job);
}

const missingArchive = (record: ModRecord): AppError =>
    new AppError('ARCHIVE_MISSING', `The archive for "${record.name}" is no longer in the download cache. Install the mod again.`);

export async function setModEnabled(m: ModsContext, gameId: string, key: string, enabled: boolean): Promise<void> {
    const { ctx } = await m.resolveGame(gameId);
    try {
        await m.locked(gameId, async () => {
            const record = await findRecord(ctx, key);
            if (record.enabled === enabled) return;
            if (enabled) await enableRecord(m, ctx, record);
            else await removeMod(ctx, key, 'disable');
        });
    } finally {
        m.changed(gameId);
    }
}

/**
 * Applies `enabled` to every mod (or the given keys), attempting all of them. A mod whose change was
 * left half done (its files could neither be moved nor put back) is settled before the next one is
 * touched (see settlePending); while it cannot be, the ones after it fail too and nothing is moved.
 * Turning on, mods the user installed over other mods' files go last, so they end up over them again.
 */
export async function setManyEnabled(
    m: ModsContext,
    gameId: string,
    enabled: boolean,
    keys?: readonly string[],
): Promise<{ changed: string[]; failed: string[]; error: AppError | null }> {
    const { ctx } = await m.resolveGame(gameId);
    const changed: string[] = [];
    const failed: string[] = [];
    let firstError: AppError | null = null;
    try {
        await m.locked(gameId, async () => {
            const records = (await loadManifest(ctx)).mods.filter((r) => r.enabled !== enabled && (!keys || keys.includes(r.key)));
            if (enabled) records.sort((a, b) => Number(a.overwriteManaged === true) - Number(b.overwriteManaged === true));
            for (const record of records) {
                try {
                    if (enabled) await enableRecord(m, ctx, record);
                    else await removeMod(ctx, record.key, 'disable');
                    changed.push(record.key);
                } catch (error) {
                    m.log.warn(`could not ${enabled ? 'enable' : 'disable'} ${record.key}`, error);
                    failed.push(record.key);
                    firstError ??= AppError.from(error);
                }
            }
        });
    } finally {
        if (changed.length > 0) m.changed(gameId);
    }
    return { changed, failed, error: firstError };
}

/** For vanilla launches: all or nothing, so a failure never leaves mods silently disabled. */
export async function disableAllMods(m: ModsContext, gameId: string): Promise<string[]> {
    const { changed, error } = await setManyEnabled(m, gameId, false);
    if (!error) return changed;
    if (changed.length === 0) throw error;
    // Taking the lock throws while a half-done change cannot be settled: the mods turned off then stay off, and are named.
    const rollback = await setManyEnabled(m, gameId, true, changed).catch((failure: unknown) => ({ changed: [] as string[], failed: changed, error: AppError.from(failure) }));
    const stuck = changed.filter((key) => !rollback.changed.includes(key));
    if (stuck.length === 0) throw error;
    m.log.error(`could not re-enable ${stuck.join(', ')} after a failed vanilla launch`, rollback.error);
    throw new AppError(error.code, `${error.message} These mods were disabled and could not be re-enabled: ${stuck.join(', ')}. Enable them again on the Mods page.`, {
        cause: error,
    });
}

export async function uninstallMod(m: ModsContext, gameId: string, key: string): Promise<void> {
    const { ctx } = await m.resolveGame(gameId);
    try {
        await m.locked(gameId, () => removeMod(ctx, key, 'uninstall'));
    } finally {
        m.changed(gameId);
    }
}

export function repairMod(m: ModsContext, gameId: string, key: string): JobRef {
    return m.startJob({ kind: 'repair', subject: { kind: 'mod', gameId, modKey: key }, title: 'Repair mod', gameId }, async (job) => {
        const { ctx } = await m.resolveGame(gameId);
        try {
            await m.locked(gameId, async () => {
                const record = await findRecord(ctx, key);
                job.log(`Re-installing ${record.name} from the download cache`);
                await reinstallFromCache(m, ctx, record, job);
            });
        } finally {
            m.changed(gameId);
        }
    });
}

/** Under the game's lock, so a mod being installed or removed is never reported as broken half-way. */
export async function verifyMods(m: ModsContext, gameId: string, key?: string): Promise<VerifyReport[]> {
    const { ctx } = await m.resolveGame(gameId);
    return m.locked(gameId, () => verifyRecords(ctx, key));
}

async function verifyRecords(ctx: GameContext, key: string | undefined): Promise<VerifyReport[]> {
    const records = (await loadManifest(ctx)).mods.filter((r) => !key || r.key === key);
    if (key && records.length === 0) throw new AppError('MOD_NOT_FOUND', 'That mod is not installed');
    const reports: VerifyReport[] = [];
    for (const record of records) {
        const missing: string[] = [];
        const modified: string[] = [];
        if (record.enabled) {
            for (const file of record.files) {
                const abs = resolveInside(ctx.root, file.path);
                const info = await lstatOrNull(abs).catch(() => null);
                if (!info?.isFile()) {
                    missing.push(file.path);
                    continue;
                }
                if (file.size !== null && info.size !== file.size) {
                    modified.push(file.path);
                    continue;
                }
                if (file.sha1 !== null && (await hashFile(abs)).sha1 !== file.sha1) modified.push(file.path);
            }
        }
        reports.push({ modKey: record.key, name: record.name, ok: missing.length === 0 && modified.length === 0, missing, modified });
    }
    return reports;
}

export async function checkModUpdates(m: ModsContext, gameId: string): Promise<ModUpdate[]> {
    const { game, ctx } = await m.resolveGame(gameId);
    const slug = game.nexusSlug;
    if (!slug) return [];
    const updates: ModUpdate[] = [];
    for (const record of (await loadManifest(ctx)).mods) {
        if (!record.nexus) continue;
        try {
            const files = await m.core.nexus.getFiles(slug, record.nexus.modId, { refresh: true });
            const installed = { fileId: record.nexus.fileId, version: record.version };
            // A file next to the main one updates within its own name; the main file follows the newest main file.
            const latest = isExtraFileKey(record.key) ? findFileUpdate(files, installed) : findUpdate(files, installed);
            if (!latest) continue;
            updates.push({
                modKey: record.key,
                name: record.name,
                modId: record.nexus.modId,
                installedVersion: record.version,
                installedFileId: record.nexus.fileId,
                latestVersion: latest.version,
                latestFileId: latest.fileId,
                latestFileName: latest.fileName,
            });
        } catch (error) {
            const appError = AppError.from(error);
            // Without a usable key nothing else will work either.
            if (appError.code === 'NEXUS_NO_KEY' || appError.code === 'NEXUS_KEY_INVALID' || appError.code === 'NEXUS_RATE_LIMITED') throw appError;
            m.log.warn(`update check failed for ${record.key}: ${appError.message}`);
        }
    }
    return updates;
}
