/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/installs.ts
* 
* Installs mods into one game: from Nexus Mods (through the archive cache) and from a local
* archive the user picked, including the local archive preview.
* 
*/
import { randomBytes } from 'node:crypto';
import { lstat, mkdir, rm } from 'node:fs/promises';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { AppError } from '@shared/errors';
import type { GameConfigArchiveInfo, InstallTarget, JobRef, LocalArchivePreview, NexusFile } from '@shared/types';
import { MAX_ARCHIVE_BYTES as MAX_CONFIG_ARCHIVE_BYTES } from '../games/catalog/user-configs';
import type { JobContext } from '../core';
import type { ModsContext } from './context';
import { MANAGED_CANCEL, installOrAsk, loadManifest, stageArchive } from './installer';
import type { ManagedAnswer, ModMetadata, StagedArchive } from './installer';
import { isExtraFileKey, localKey, nameFromFileName, nexusKey } from './store/keys';
import type { ModRecord } from './store/manifest';
import { managedFiles } from './plan/loader-files';
import { NO_FACTS, scanFacts } from './plan/facts';
import { checkRequirements } from './plan/requirements';
import { planInstall, shownTarget } from './plan/planner';
import { SCANNED_PAK } from './plan/marker';
import { ARCHIVE_FILE } from '../archive';

/** Largest total .pak/.utoc size scanned for the logic-mod marker when only previewing. */
const PREVIEW_SCAN_LIMIT = 1024 * 1024 * 1024;

// ───────────────────────────── Nexus install ─────────────────────────────

export interface InstallNexusArgs {
    gameId: string;
    modId: number;
    fileId: number;
    nxmToken?: string;
    /** Keep the installed main file of this mod and add this file next to it. */
    alongside?: boolean;
    /** An update: replace exactly this installed mod (of the same mod page). */
    replaces?: string;
}

/** Optional and miscellaneous files are add-ons to the main file, so they install next to it. */
const EXTRA_CATEGORIES: ReadonlySet<NexusFile['category']> = new Set(['optional', 'miscellaneous']);

/**
 * The key a Nexus file installs under. The same file again replaces itself, and so does a newer
 * upload under the same file name on the mod page (an update of that file). An optional or
 * miscellaneous file, or any file asked for `alongside`, gets its own key next to the main file
 * (`nexus:<modId>:<fileId>`). Anything else is the mod's main file: it replaces the installed one,
 * which is how updates and switching versions work. `files` is the mod page's file list.
 */
export function nexusSlotKey(
    records: readonly Pick<ModRecord, 'key' | 'nexus'>[],
    modId: number,
    file: Pick<NexusFile, 'fileId' | 'category' | 'name'>,
    files: readonly Pick<NexusFile, 'fileId' | 'name'>[],
    alongside = false,
): string {
    const ofMod = records.filter((r) => r.nexus?.modId === modId);
    const same = ofMod.find((r) => r.nexus?.fileId === file.fileId);
    if (same) return same.key;
    const nameOf = (fileId: number | undefined): string => files.find((f) => f.fileId === fileId)?.name.trim().toLowerCase() ?? '';
    const name = file.name.trim().toLowerCase();
    const sameName = name ? ofMod.find((r) => nameOf(r.nexus?.fileId) === name) : undefined;
    if (sameName) return sameName.key;
    const main = nexusKey(modId);
    const mainTaken = records.some((r) => r.key === main);
    if (EXTRA_CATEGORIES.has(file.category) || (alongside && mainTaken)) return nexusKey(modId, file.fileId);
    return main;
}

type NxmGrant = NonNullable<ReturnType<ModsContext['core']['nexus']['nxmGrant']>>;

const linkExpired = (): AppError => new AppError('NOT_FOUND', 'This download link has expired. Use "Mod manager download" on Nexus Mods again.');

/**
 * Downloads with an nxm link's key. The Nexus service keeps the link until `download` has succeeded:
 * one that failed puts it back in front of the user, who can try again with the same link.
 */
async function withNxmLink<T>(m: ModsContext, token: string | undefined, download: () => Promise<T>): Promise<T> {
    if (token === undefined) return download();
    m.core.nexus.nxmStarted(token);
    try {
        const result = await download();
        m.core.nexus.nxmUsed(token);
        return result;
    } catch (error) {
        m.core.nexus.nxmFailed(token, error);
        throw error;
    }
}

export async function installNexusMod(m: ModsContext, args: InstallNexusArgs): Promise<JobRef> {
    const { game } = await m.resolveGame(args.gameId);
    const slug = game.nexusSlug;
    if (!slug) throw new AppError('UNSUPPORTED', `${game.name} has no Nexus Mods page`);
    let nxm: NxmGrant | undefined;
    if (args.nxmToken) {
        nxm = m.core.nexus.nxmGrant(args.nxmToken) ?? undefined;
        if (!nxm) throw linkExpired();
        // A link for something else is left alone: it still works for the mod it was for.
        if (nxm.gameSlug !== slug || nxm.modId !== args.modId || nxm.fileId !== args.fileId) throw new AppError('INVALID_ARGS', 'The download link does not match the selected mod');
    }
    const mod = await m.core.nexus.getMod(slug, args.modId).catch(() => null);
    const title = `Install ${mod?.name ?? `mod ${args.modId}`}`;
    return m.startJob({ kind: 'install', subject: { kind: 'nexusFile', gameId: args.gameId, modId: args.modId, fileId: args.fileId }, title, gameId: args.gameId }, async (job) => {
        // The archive in the cache is the link's work done. Up to there a failure leaves it usable.
        const { file, files, archive } = await withNxmLink(m, args.nxmToken, async () => {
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
                nxm: nxm && { key: nxm.key, expires: nxm.expires },
                signal: job.signal,
                onProgress: ({ receivedBytes, totalBytes }) =>
                    job.progress(totalBytes ? (0.5 * receivedBytes) / totalBytes : null, `Downloading ${formatMb(receivedBytes)}${totalBytes ? ` / ${formatMb(totalBytes)}` : ''}`),
            });
            return { file, files, archive };
        });
        try {
            job.throwIfCancelled();
            const modName = mod?.name ?? nameFromFileName(file.fileName, args.modId);
            const meta: ModMetadata = {
                key: nexusKey(args.modId),
                source: 'nexus',
                name: modName,
                version: file.version || mod?.version || '',
                nexus: { modId: args.modId, fileId: args.fileId },
                archive: { ref: archive.ref, fileName: archive.fileName },
                pictureUrl: mod?.pictureUrl ?? null,
                summary: mod?.summary ?? null,
                requestedTarget: 'auto',
            };
            await installMeta(m, args.gameId, archive.absPath, meta, job, [0.5, 1], (records) => {
                const replaced = args.replaces ? records.find((r) => r.key === args.replaces && r.nexus?.modId === args.modId) : undefined;
                const key = replaced?.key ?? nexusSlotKey(records, args.modId, file, files, args.alongside);
                // The choice offered first if it would replace managed files: this mod's last one, else the setting.
                const previous = records.find((r) => r.key === key);
                const overwriteManaged = previous?.overwriteManaged ?? !m.core.settings.get().installs.skipManaged;
                // A file next to the main one is named after both, so the two can be told apart.
                return key === meta.key ? { ...meta, overwriteManaged } : { ...meta, key, overwriteManaged, name: isExtraFileKey(key) && file.name && file.name !== modName ? `${modName}: ${file.name}`.slice(0, 200) : modName };
            });
        } finally {
            archive.release();
        }
    });
}

/**
 * "Mod manager download" of a game config, step one: downloads the link's file to the temp folder
 * (nothing bigger than a config archive may be) and holds it there under the link's token until the
 * user has answered. Needs no managed game.
 */
async function downloadGameConfig(m: ModsContext, token: string): Promise<string> {
    const taken = m.core.nexus.nxmGrant(token);
    if (!taken) throw linkExpired();
    // Not used up until the file is downloaded: asking again after a failure tries again.
    const download = await withNxmLink(m, token, async () => {
        const files = await m.core.nexus.getFiles(taken.gameSlug, taken.modId);
        const file = files.find((f) => f.fileId === taken.fileId);
        if (!file) throw new AppError('MOD_NOT_FOUND', 'This file is no longer available on Nexus Mods');
        const url = await m.core.nexus.getDownloadUrl(taken.gameSlug, taken.modId, taken.fileId, { key: taken.key, expires: taken.expires });
        const ext = /\.(zip|7z|rar)$/i.exec(file.fileName)?.[0]?.toLowerCase() ?? '.zip';
        await mkdir(m.core.paths.tempDir, { recursive: true });
        const path = join(m.core.paths.tempDir, `game-config-${randomBytes(6).toString('hex')}${ext}`);
        await m.core.downloads.toFile(url, path, { maxBytes: MAX_CONFIG_ARCHIVE_BYTES });
        return path;
    });
    m.configDownloads.set(token, download);
    return download;
}

/** Deletes the held download of a link (the user said no, or it is installed), and the link with it. */
export async function discardGameConfigFromNxm(m: ModsContext, token: string): Promise<void> {
    const download = m.configDownloads.get(token);
    m.configDownloads.delete(token);
    m.core.nexus.dismissNxm(token);
    if (download) await rm(download, { force: true }).catch(() => undefined);
}

/**
 * What the link's file is, before anything is installed: the config's name, whether it would replace
 * an installed one, and what it makes the app download and overwrite. The download is held for
 * `installGameConfigFromNxm` (or `discardGameConfigFromNxm`).
 */
export async function inspectGameConfigFromNxm(m: ModsContext, token: string): Promise<GameConfigArchiveInfo> {
    const download = m.configDownloads.get(token) ?? (await downloadGameConfig(m, token));
    try {
        return await m.core.games.configs.inspectArchive(download);
    } catch (error) {
        await discardGameConfigFromNxm(m, token);
        throw error;
    }
}

/**
 * Installs the link's file as a game config and deletes the download: the config itself is kept in
 * the games folder, so the cache needs no copy. An installed config of the same game is only replaced
 * with `replace`, which the caller sets once the user agreed to it; without it that is INVALID_ARGS.
 */
export async function installGameConfigFromNxm(m: ModsContext, token: string, replace: boolean): Promise<GameConfigArchiveInfo> {
    const download = m.configDownloads.get(token) ?? (await downloadGameConfig(m, token));
    try {
        return await m.core.games.configs.importArchive(download, replace);
    } finally {
        await discardGameConfigFromNxm(m, token);
    }
}

const formatMb = (bytes: number): string => `${(bytes / 1_048_576).toFixed(1)} MB`;

/**
 * Installs under the lock unless the same file is already installed and enabled. `choose` may pick
 * the final metadata (its key) from what is installed, under the same lock.
 *
 * When the user has to choose (the mod would replace files the hub manages) the lock is let go
 * while the dialog is open, so the game is not blocked for as long as it stays unanswered. With the
 * answer everything is looked at again under the lock: it is used only if it is still about the
 * same files, otherwise the user is asked about what is there now.
 */
export async function installMeta(
    m: ModsContext,
    gameId: string,
    archivePath: string,
    given: ModMetadata,
    job: JobContext,
    range: [number, number],
    choose?: (records: readonly ModRecord[]) => ModMetadata,
): Promise<void> {
    let staged: StagedArchive | null = null;
    let answer: ManagedAnswer | null = null;
    let announced = false;
    try {
        for (;;) {
            const pending = await m.locked(gameId, async () => {
                const { ctx } = await m.resolveGame(gameId);
                const records = (await loadManifest(ctx)).mods;
                const meta = choose ? choose(records) : given;
                const existing = records.find((r) => r.key === meta.key);
                if (existing?.enabled && meta.nexus && existing.nexus?.fileId === meta.nexus.fileId) {
                    job.log(`${meta.name} is already installed`);
                    return null;
                }
                if (existing && !announced) job.log(`Replacing the installed version of ${existing.name}`);
                announced = true;
                staged ??= await m.stage(archivePath, job, range);
                job.throwIfCancelled();
                const outcome = await installOrAsk(ctx, staged, meta, m.steps(job, range), answer);
                if ('ask' in outcome) return outcome;
                job.log(`Installed ${meta.name}`);
                return null;
            });
            if (!pending) return;
            const choice = await job.ask(pending.ask);
            // Whatever has changed meanwhile, "cancel" cancels.
            if (choice === MANAGED_CANCEL) throw new AppError('CANCELLED', 'Install cancelled');
            answer = { signature: pending.signature, choice };
        }
    } finally {
        await (staged as StagedArchive | null)?.cleanup();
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

const stemOf = (path: string): string => basename(path).replace(ARCHIVE_FILE, '');

export async function previewLocalArchive(
    m: ModsContext,
    args: { gameId: string; archivePath: string; target?: InstallTarget },
    signal?: AbortSignal,
): Promise<LocalArchivePreview> {
    const abs = await checkLocalArchive(m, args.archivePath);
    const { ctx } = await m.resolveGame(args.gameId);
    const target = args.target ?? 'auto';
    const entries = await m.core.archives.list(abs, { signal });
    const suggestedName = nameFromFileName(stemOf(abs));
    const pakEntries = entries.filter((e) => !e.isDirectory && SCANNED_PAK.test(e.path));
    const pakBytes = pakEntries.reduce((sum, e) => sum + e.sizeBytes, 0);
    let hints = NO_FACTS;
    if (target === 'auto' && pakEntries.length > 0 && pakBytes <= PREVIEW_SCAN_LIMIT) {
        // Only the files the facts are read from: a preview never unpacks the whole archive.
        const staged = await stageArchive({ archives: m.core.archives, tempDir: m.core.paths.tempDir }, abs, { signal }, ['pak', 'utoc']);
        try {
            hints = await scanFacts(staged.dir, staged.entries, signal);
        } finally {
            await staged.cleanup();
        }
    }
    const plan = planInstall({ entries, layout: ctx.layout, rules: ctx.rules, target, modName: suggestedName, hints });
    const placed = plan.files.map((f) => ({ path: f.archivePath, dest: f.dest, rule: f.rule }));
    const needs = await checkRequirements(ctx, plan);
    const records = (await loadManifest(ctx)).mods;
    const managed = await managedFiles(ctx.root, plan.files.map((f) => f.dest), records, localKey(suggestedName));
    return { archivePath: abs, suggestedName, entries, suggestedTarget: shownTarget(plan, { rules: ctx.rules }), skipped: plan.skipped, placed, needs, managed };
}

export async function installLocalArchive(
    m: ModsContext,
    args: { gameId: string; archivePath: string; name?: string; target?: InstallTarget; overwriteManaged?: boolean },
): Promise<JobRef> {
    const abs = await checkLocalArchive(m, args.archivePath);
    const { game } = await m.resolveGame(args.gameId);
    const name = (args.name ?? nameFromFileName(stemOf(abs))).trim().slice(0, 120) || 'Local mod';
    return m.startJob({ kind: 'install', subject: { kind: 'mod', gameId: args.gameId, modKey: localKey(name) }, title: `Install ${name}`, gameId: args.gameId }, async (job) => {
        job.progress(null, 'Copying archive to the cache');
        const cached = await m.cache.addLocal(abs, game.gameKey, job.signal);
        try {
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
                // Chosen in the install dialog (which showed the managed files): not asked again.
                ...(args.overwriteManaged !== undefined ? { overwriteManaged: args.overwriteManaged, managedChoiceMade: true } : { overwriteManaged: !m.core.settings.get().installs.skipManaged }),
            };
            await installMeta(m, args.gameId, cached.absPath, meta, job, [0.1, 1]);
        } finally {
            cached.release();
        }
    });
}
