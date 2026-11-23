/** Mod operations on one game: listing, installing, enabling, verifying, updates. */
import { lstat } from 'node:fs/promises';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { AppError } from '@shared/errors';
import { cleanVersion } from '@shared/text';
import type { InstallTarget, InstalledMod, JobRef, LocalArchivePreview, ModUpdate, VerifyReport } from '@shared/types';
import type { JobContext } from '../core';
import type { ModsContext } from './context';
import { hashFile, lstatOrNull, resolveInside } from './fsutil';
import { loadManifest, removeMod, stageArchive } from './installer';
import type { ModMetadata } from './installer';
import { localKey, nameFromFileName, nexusKey } from './keys';
import type { ModRecord } from './manifest';
import { hasLogicModMarker } from './marker';
import type { GameContext } from './placement';
import { planInstall } from './rules';
import { findUpdate } from './updates';

/** Largest total .pak/.utoc size scanned for the logic-mod marker when only previewing. */
const PREVIEW_SCAN_LIMIT = 1024 * 1024 * 1024;

export function toInstalledMod(record: ModRecord, archiveAvailable: boolean): InstalledMod {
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
        installedAt: record.installedAt,
        fileCount: record.files.length,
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
});

async function findRecord(ctx: GameContext, key: string): Promise<ModRecord> {
    const record = (await loadManifest(ctx)).mods.find((m) => m.key === key);
    if (!record) throw new AppError('MOD_NOT_FOUND', 'That mod is not installed');
    return record;
}

/** Artwork/summary looked up for mods that have none recorded (imports from the old app). null = looked up, nothing found. */
const artwork = new Map<string, { pictureUrl: string | null; summary: string | null } | null>();
const artworkLookups = new Set<string>();

/** Fetches missing artwork in the background (Nexus results are cached for a day) and announces it once. */
function lookUpArtwork(m: ModsContext, gameId: string, slug: string, modIds: number[]): void {
    if (modIds.length === 0 || artworkLookups.has(gameId) || !m.core.nexus.state().hasKey) return;
    artworkLookups.add(gameId);
    void (async () => {
        let found = false;
        for (const modId of modIds) {
            try {
                const mod = await m.core.nexus.getMod(slug, modId);
                artwork.set(`${slug}:${modId}`, { pictureUrl: mod.pictureUrl, summary: mod.summary || null });
                found ||= mod.pictureUrl !== null;
            } catch (error) {
                const code = AppError.from(error).code;
                // hidden/removed mods will never have artwork; anything else may work next time
                if (code === 'NOT_FOUND' || code === 'NEXUS_ERROR') artwork.set(`${slug}:${modId}`, null);
                else break;
            }
        }
        if (found) m.core.events.emit('mods.changed', { gameId });
    })().finally(() => artworkLookups.delete(gameId));
}

export async function listMods(m: ModsContext, gameId: string): Promise<InstalledMod[]> {
    const { game, ctx } = await m.resolveGame(gameId);
    const manifest = await loadManifest(ctx);
    const mods = await Promise.all(manifest.mods.map(async (r) => toInstalledMod(r, r.archive ? await m.cache.exists(r.archive.ref) : false)));
    const slug = game.nexusSlug;
    if (slug) {
        const missing: number[] = [];
        for (const mod of mods) {
            if (mod.pictureUrl || !mod.nexus) continue;
            const known = artwork.get(`${slug}:${mod.nexus.modId}`);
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
    const { mods } = await loadManifest(ctx);
    return { installed: mods.length, enabled: mods.filter((r) => r.enabled).length };
}

/** Re-installs a mod from its cached archive (caller holds the lock). */
async function reinstallFromCache(m: ModsContext, ctx: GameContext, record: ModRecord, job?: JobContext): Promise<void> {
    if (!record.archive || !(await m.cache.exists(record.archive.ref))) {
        throw new AppError('ARCHIVE_MISSING', `The archive for "${record.name}" is no longer in the download cache. Install the mod again.`);
    }
    await m.installArchive(ctx, m.cache.absPath(record.archive.ref), metadataOf(record), job);
}

export async function setModEnabled(m: ModsContext, gameId: string, key: string, enabled: boolean): Promise<void> {
    const { ctx } = await m.resolveGame(gameId);
    try {
        await m.locked(gameId, async () => {
            const record = await findRecord(ctx, key);
            if (record.enabled === enabled) return;
            if (enabled) await reinstallFromCache(m, ctx, record);
            else await removeMod(ctx, key, 'disable');
        });
    } finally {
        m.changed(gameId);
    }
}

/** Applies `enabled` to every mod (or the given keys), attempting all of them. */
export async function setManyEnabled(
    m: ModsContext,
    gameId: string,
    enabled: boolean,
    keys?: readonly string[],
): Promise<{ changed: string[]; error: AppError | null }> {
    const { ctx } = await m.resolveGame(gameId);
    const changed: string[] = [];
    let firstError: AppError | null = null;
    try {
        await m.locked(gameId, async () => {
            const records = (await loadManifest(ctx)).mods.filter((r) => r.enabled !== enabled && (!keys || keys.includes(r.key)));
            for (const record of records) {
                try {
                    if (enabled) await reinstallFromCache(m, ctx, record);
                    else await removeMod(ctx, record.key, 'disable');
                    changed.push(record.key);
                } catch (error) {
                    m.log.warn(`could not ${enabled ? 'enable' : 'disable'} ${record.key}`, error);
                    firstError ??= AppError.from(error);
                }
            }
        });
    } finally {
        if (changed.length > 0) m.changed(gameId);
    }
    return { changed, error: firstError };
}

/** For vanilla launches: all or nothing, so a failure never leaves mods silently disabled. */
export async function disableAllMods(m: ModsContext, gameId: string): Promise<string[]> {
    const { changed, error } = await setManyEnabled(m, gameId, false);
    if (!error) return changed;
    await setManyEnabled(m, gameId, true, changed);
    throw error;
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
    return m.startJob({ kind: 'repair', title: 'Repair mod', gameId }, async (job) => {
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

export async function verifyMods(m: ModsContext, gameId: string, key?: string): Promise<VerifyReport[]> {
    const { ctx } = await m.resolveGame(gameId);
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
            const latest = findUpdate(files, { fileId: record.nexus.fileId, version: record.version });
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

// ───────────────────────────── Nexus install ─────────────────────────────

export interface InstallNexusArgs {
    gameId: string;
    modId: number;
    fileId: number;
    nxmToken?: string;
}

export async function installNexusMod(m: ModsContext, args: InstallNexusArgs): Promise<JobRef> {
    const { game } = await m.resolveGame(args.gameId);
    const slug = game.nexusSlug;
    if (!slug) throw new AppError('UNSUPPORTED', `${game.name} has no Nexus Mods page`);
    let nxm: { key: string; expires: number } | undefined;
    if (args.nxmToken) {
        const taken = m.core.nexus.takeNxmToken(args.nxmToken);
        if (!taken) throw new AppError('NOT_FOUND', 'This download link has expired. Use "Mod manager download" on Nexus Mods again.');
        if (taken.gameSlug !== slug || taken.modId !== args.modId || taken.fileId !== args.fileId) {
            throw new AppError('INVALID_ARGS', 'The download link does not match the selected mod');
        }
        nxm = { key: taken.key, expires: taken.expires };
    }
    const mod = await m.core.nexus.getMod(slug, args.modId).catch(() => null);
    const title = `Install ${mod?.name ?? `mod ${args.modId}`}`;
    return m.startJob({ kind: 'install', title, gameId: args.gameId }, async (job) => {
        const files = await m.core.nexus.getFiles(slug, args.modId);
        const file = files.find((f) => f.fileId === args.fileId);
        if (!file) throw new AppError('MOD_NOT_FOUND', 'This file is no longer available on Nexus Mods');
        job.log(`Getting ${file.fileName}`);
        const archive = await m.cache.ensureNexus({
            gameKey: game.gameKey,
            nexusSlug: slug,
            modId: args.modId,
            fileId: args.fileId,
            fileName: file.fileName,
            nxm,
            signal: job.signal,
            onProgress: ({ receivedBytes, totalBytes }) =>
                job.progress(totalBytes ? (0.5 * receivedBytes) / totalBytes : null, `Downloading ${formatMb(receivedBytes)}${totalBytes ? ` / ${formatMb(totalBytes)}` : ''}`),
        });
        job.throwIfCancelled();
        const meta: ModMetadata = {
            key: nexusKey(args.modId),
            source: 'nexus',
            name: mod?.name ?? nameFromFileName(file.fileName, args.modId),
            version: file.version || mod?.version || '',
            nexus: { modId: args.modId, fileId: args.fileId },
            archive: { ref: archive.ref, fileName: archive.fileName },
            pictureUrl: mod?.pictureUrl ?? null,
            summary: mod?.summary ?? null,
            requestedTarget: 'auto',
        };
        await installMeta(m, args.gameId, archive.absPath, meta, job, [0.5, 1]);
    });
}

const formatMb = (bytes: number): string => `${(bytes / 1_048_576).toFixed(1)} MB`;

/** Installs under the lock unless the same file is already installed and enabled. */
export async function installMeta(m: ModsContext, gameId: string, archivePath: string, meta: ModMetadata, job: JobContext, range: [number, number]): Promise<void> {
    try {
        await m.locked(gameId, async () => {
            const { ctx } = await m.resolveGame(gameId);
            const existing = (await loadManifest(ctx)).mods.find((r) => r.key === meta.key);
            if (existing?.enabled && meta.nexus && existing.nexus?.fileId === meta.nexus.fileId) {
                job.log(`${meta.name} is already installed`);
                return;
            }
            if (existing) job.log(`Replacing the installed version of ${existing.name}`);
            await m.installArchive(ctx, archivePath, meta, job, range);
            job.log(`Installed ${meta.name}`);
        });
    } finally {
        m.changed(gameId);
    }
}

// ───────────────────────────── local archives ─────────────────────────────

/** Validates an archive path from the renderer: absolute, local, an existing regular file of a supported type. Only ever read. */
export async function checkLocalArchive(m: ModsContext, archivePath: string): Promise<string> {
    if (!isAbsolute(archivePath)) throw new AppError('INVALID_ARGS', 'Archive path must be absolute');
    if (/^[\\/]{2}/.test(archivePath)) throw new AppError('FORBIDDEN', 'Archives on network or device paths are not supported; copy the file to this PC first');
    const abs = resolve(archivePath);
    if (!m.core.archives.isSupported(abs)) throw new AppError('ARCHIVE_INVALID', 'Unsupported archive type (use .zip, .7z or .rar)');
    let info;
    try {
        info = await lstat(abs);
    } catch (error) {
        throw new AppError('ARCHIVE_MISSING', 'The archive file could not be found', { cause: error });
    }
    if (!info.isFile()) throw new AppError('ARCHIVE_INVALID', 'That is not a regular file');
    return abs;
}

const stemOf = (path: string): string => basename(path).replace(/\.(zip|7z|rar)$/i, '');

export async function previewLocalArchive(m: ModsContext, args: { gameId: string; archivePath: string; target?: InstallTarget }): Promise<LocalArchivePreview> {
    const abs = await checkLocalArchive(m, args.archivePath);
    const { ctx } = await m.resolveGame(args.gameId);
    const target = args.target ?? 'auto';
    const entries = await m.core.archives.list(abs);
    const suggestedName = nameFromFileName(stemOf(abs));
    const pakEntries = entries.filter((e) => !e.isDirectory && /\.(pak|utoc)$/i.test(e.path));
    const pakBytes = pakEntries.reduce((sum, e) => sum + e.sizeBytes, 0);
    let logicModMarker = false;
    if (target === 'auto' && pakEntries.length > 0 && pakBytes <= PREVIEW_SCAN_LIMIT) {
        const staged = await stageArchive({ archives: m.core.archives, tempDir: m.core.paths.tempDir }, abs);
        try {
            logicModMarker = await hasLogicModMarker(staged.entries.filter((e) => !e.isDirectory).map((e) => join(staged.dir, ...e.path.split('/'))));
        } finally {
            await staged.cleanup();
        }
    }
    const plan = planInstall({ entries, layout: ctx.layout, target, modName: suggestedName, hints: { logicModMarker } });
    return { archivePath: abs, suggestedName, entries, suggestedTarget: plan.target, skipped: plan.skipped };
}

export async function installLocalArchive(
    m: ModsContext,
    args: { gameId: string; archivePath: string; name?: string; target?: InstallTarget },
): Promise<JobRef> {
    const abs = await checkLocalArchive(m, args.archivePath);
    const { game } = await m.resolveGame(args.gameId);
    const name = (args.name ?? nameFromFileName(stemOf(abs))).trim().slice(0, 120) || 'Local mod';
    return m.startJob({ kind: 'install', title: `Install ${name}`, gameId: args.gameId }, async (job) => {
        job.progress(null, 'Copying archive to the cache');
        const cached = await m.cache.addLocal(abs, game.gameKey, job.signal);
        job.throwIfCancelled();
        const meta: ModMetadata = {
            key: localKey(name),
            source: 'local',
            name,
            version: '',
            nexus: null,
            archive: { ref: cached.ref, fileName: cached.fileName },
            pictureUrl: null,
            summary: null,
            requestedTarget: args.target ?? 'auto',
        };
        await installMeta(m, args.gameId, cached.absPath, meta, job, [0.1, 1]);
    });
}
