/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/modloader/install.ts
*
* Runs the shared loader install job: download, stage, place with rollback and record, for the loader and its parts.
*
*/
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, lstat, mkdir, rm, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { AppError } from '@shared/errors';
import type { ModloaderSource, ModloaderSpec } from '@shared/types';
import type { Core, JobContext, LoaderArchiveQuery, ResolvedGame } from '../core';
import type { LoaderDriver } from './drivers';
import { Placement, relativeDirsOf, removeEmptyDirs } from './place';
import { emptyRecord, isAppOwned, isInside, readLegacyRecord, readRecord, toRelative, writeRecord } from './record';
import type { LegacyRecord, LoaderInstallFrom, LoaderRecord, ModloaderRecord } from './record';
import { hashFile } from '../base/fs';
import { requireHttps, resolveSource } from './source';
import type { NxmGrant } from './source';
import { forgetLegacyRecord } from './uninstall';
import { LOADER_BACKUP_DIR } from '../game-files/app-files';

const PATCH_MAX_BYTES = 10 * 1024 * 1024;
/** Largest loader release (or part) downloaded. Releases are tens of megabytes; a config can point anywhere. */
export const LOADER_MAX_BYTES = 512 * 1024 * 1024;

async function sha256Of(path: string, signal?: AbortSignal): Promise<string> {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(path, { signal })) hash.update(chunk as Buffer);
    return hash.digest('hex');
}

/** Deletes `path` and throws unless it has the SHA-256 the config names for it. */
async function requireSha256(path: string, expected: string, what: string, signal?: AbortSignal): Promise<void> {
    const actual = await sha256Of(path, signal);
    if (actual === expected.toLowerCase()) return;
    await rm(path, { force: true }).catch(() => undefined);
    throw new AppError('ARCHIVE_INVALID', `${what} is not the file the game config expects (its SHA-256 is ${actual}, the config says ${expected.toLowerCase()}). Nothing was installed.`);
}

/** " (set by this game's config)" for a config the user installed or made: the download location is the config's word, not the app's. */
const configNote = (game: ResolvedGame): string => (game.definition.source === 'user' ? " (set by this game's config)" : '');

/** What installing a loader needs: its downloads, the archive cache and the unpacker. */
export type InstallCore = Pick<Core, 'archives' | 'downloads' | 'mods' | 'nexus' | 'paths'>;

async function applyPatches(
    core: InstallCore,
    game: ResolvedGame,
    spec: ModloaderSpec,
    placement: Placement,
    stagingDir: string,
    label: string,
    ctx: JobContext,
    previousFiles: ReadonlySet<string>,
): Promise<void> {
    let index = 0;
    const previous = new Set([...previousFiles].map((file) => file.toLowerCase()));
    for (const [relativePath, url] of Object.entries(spec.patches)) {
        ctx.throwIfCancelled();
        const parsed = requireHttps(url, `A ${label} patch`);
        const dest = resolve(game.paths.root, relativePath);
        if (!isInside(game.paths.root, dest)) throw new AppError('ARCHIVE_UNSAFE', `Patch target is outside the game folder: ${relativePath}`);
        // The app's records and the originals it saved are in the game folder too: a config never replaces those.
        if (isAppOwned(toRelative(game.paths.root, dest))) throw new AppError('ARCHIVE_UNSAFE', `Patch target is one of the app's own files: ${relativePath}`);
        const temp = join(stagingDir, 'patches', String(index++));
        ctx.log(`Patching ${relativePath} with a file from ${parsed.host}${configNote(game)}`);
        await core.downloads.toFile(parsed.toString(), temp, { signal: ctx.signal, maxBytes: PATCH_MAX_BYTES });
        const expected = spec.patchHashes?.[relativePath];
        if (expected) await requireSha256(temp, expected, `The patch for ${relativePath}`, ctx.signal);
        // A file that is there and is not the loader's (the game's own, or the player's) is saved first and
        // put back when the loader is uninstalled; one this install or the previous one placed is just replaced.
        const ownFile = previous.has(toRelative(game.paths.root, dest).toLowerCase());
        await placement.placeFile(temp, dest, { keepOriginal: !ownFile });
    }
}

/** Files and folders of the previous app's UE4SS record (palhub.config.json), relative to the root. */
async function legacyPlaced(root: string, legacy: LegacyRecord): Promise<{ files: string[]; dirs: string[] }> {
    const files: string[] = [];
    const dirs: string[] = [];
    for (const entry of legacy.entries) {
        try {
            ((await lstat(entry)).isDirectory() ? dirs : files).push(toRelative(root, entry));
        } catch {
            // already gone
        }
    }
    return { files, dirs };
}

export interface InstallOptions {
    /** A "Mod manager download" link for one of the spec's (or a part's) Nexus sources. */
    nxm?: NxmGrant | null;
    /**
     * The one download the link is for: 'core' (the loader itself) or a part's id. No other download of
     * the install is given the link: a loader and its part can share a Nexus page, and each has its own file.
     * Without it, the part named by `only`, else the loader.
     */
    nxmFor?: string;
    /** The loader's files are there but were not installed by the app. */
    external?: boolean;
    /**
     * Install only this part (its id), e.g. the one an nxm link was for or a missing one. Otherwise the
     * loader is installed, then each of its parts that can be downloaded right away.
     */
    only?: string;
    /** An archive the user dropped on the app: installed as the loader, or as `part`, instead of a download. */
    local?: { path: string; version: string; part?: string };
}

/** One download of an install: the loader itself ("core") or one of its parts. */
interface Piece {
    id: string;
    label: string;
    sources: ModloaderSource[];
}

const CORE = 'core';

function previousOf(record: ModloaderRecord, spec: ModloaderSpec, piece: Piece): LoaderRecord | null {
    return (piece.id === CORE ? record.loaders[spec.kind] : record.parts?.[spec.kind]?.[piece.id]) ?? null;
}

function setRecord(record: ModloaderRecord, spec: ModloaderSpec, piece: Piece, entry: LoaderRecord): void {
    if (piece.id === CORE) {
        record.loaders[spec.kind] = entry;
        return;
    }
    record.parts ??= {};
    record.parts[spec.kind] = { ...(record.parts[spec.kind] ?? {}), [piece.id]: entry };
}

/** What a piece is installed from: the archive on disk, and the version and source recorded. */
interface ObtainedArchive {
    archive: string;
    version: string;
    from: LoaderInstallFrom;
}

/**
 * The archive for one piece. A file the user dropped (`options.local`, for this piece) is copied into
 * the game's loaders folder in the cache. Otherwise the first usable source is found, and its release
 * is downloaded, or reused when the cache has that exact one (<cache>/<game>/loaders/; matched on the
 * game, loader, part, version and source).
 */
async function obtainArchive(core: InstallCore, game: ResolvedGame, spec: ModloaderSpec, ctx: JobContext, piece: Piece, options: InstallOptions): Promise<ObtainedArchive> {
    const isCore = piece.id === CORE;
    const label = piece.label;
    const local = options.local && (options.local.part ?? CORE) === piece.id ? options.local : null;
    if (local) {
        const { sha1 } = await hashFile(local.path, ctx.signal);
        const query: LoaderArchiveQuery = { gameKey: game.gameKey, loader: spec.kind, part: isCore ? null : piece.id, version: local.version, source: `file:${sha1}` };
        const cached = await core.mods.loaderArchives.find(query);
        const target = cached ?? core.mods.loaderArchives.target(query, basename(local.path));
        if (!cached) {
            ctx.log(`${label} ${local.version} from ${basename(local.path)}`);
            await mkdir(dirname(target.absPath), { recursive: true });
            await copyFile(local.path, target.absPath);
            await core.mods.loaderArchives.register(query, target);
        }
        return { archive: target.absPath, version: local.version, from: 'file' };
    }

    ctx.progress(null, `Finding the ${label} download`);
    const source = await resolveSource({ ...spec, sources: piece.sources }, core, {
        signal: ctx.signal,
        nxm: options.nxm && (options.nxmFor ?? options.only ?? CORE) === piece.id ? options.nxm : null,
        label,
        log: (text, level) => ctx.log(text, level),
    });
    ctx.log(`${label} ${source.version} (from ${source.from})`);
    const nexusSource = source.nexus;
    const query: LoaderArchiveQuery = {
        gameKey: game.gameKey,
        loader: spec.kind,
        part: isCore ? null : piece.id,
        version: source.version,
        source: nexusSource ? `nexus:${nexusSource.game}:${nexusSource.modId}:${nexusSource.fileId}` : (source.url ?? `${source.from}:${source.version}`),
    };
    const cached = await core.mods.loaderArchives.find(query);
    const target = cached ?? core.mods.loaderArchives.target(query, source.fileName);
    if (cached) {
        ctx.log(`Using cached ${source.fileName}`);
        if (source.sha256) await requireSha256(target.absPath, source.sha256, `The cached ${label} download`, ctx.signal);
    } else {
        const nexus = source.nexus;
        const url = source.url ?? (nexus ? await core.nexus.getDownloadUrl(nexus.game, nexus.modId, nexus.fileId, nexus.nxm) : null);
        if (!url) throw new AppError('INTERNAL', `No download link for ${label}`);
        ctx.log(source.from === 'nexus' ? `Downloading ${source.fileName} from Nexus Mods` : `Downloading ${url}`);
        if (source.from === 'url') ctx.log(`${label} comes from ${requireHttps(url, `The ${label} download`).host}, a direct link${configNote(game)}`, 'warn');
        await core.downloads.toFile(url, target.absPath, {
            signal: ctx.signal,
            maxBytes: LOADER_MAX_BYTES,
            onProgress: ({ receivedBytes, totalBytes }) => {
                const mb = (n: number) => (n / 1_048_576).toFixed(1);
                ctx.progress(totalBytes ? (receivedBytes / totalBytes) * 0.6 : null, `Downloading ${mb(receivedBytes)}${totalBytes ? ` / ${mb(totalBytes)}` : ''} MB`);
            },
        });
        if (source.sha256) await requireSha256(target.absPath, source.sha256, `The ${label} download`, ctx.signal);
        await core.mods.loaderArchives.register(query, target);
    }
    return { archive: target.absPath, version: source.version, from: source.from };
}

/**
 * Finds one piece's release (first usable source), downloads it (or reuses the cached archive under
 * `<cacheDir>/<game>/loaders/`), extracts into a staging dir and lets the driver copy it into the game,
 * then (the loader only) applies patches, and records the placed files. Over a previous app install,
 * files the new version no longer has are removed afterwards (never the driver's protected paths), so a
 * failure at any step rolls back to the previous install exactly.
 */
async function installPiece(core: InstallCore, game: ResolvedGame, spec: ModloaderSpec, driver: LoaderDriver, ctx: JobContext, piece: Piece, options: InstallOptions): Promise<void> {
    const root = game.paths.root;
    const isCore = piece.id === CORE;
    const label = piece.label;
    const source = await obtainArchive(core, game, spec, ctx, piece, options);
    const archive = source.archive;
    ctx.throwIfCancelled();

    const before = (await readRecord(root)) ?? emptyRecord();
    const previous = previousOf(before, spec, piece);
    const legacy = isCore && spec.kind === 'ue4ss' && !previous ? await readLegacyRecord(root) : null;
    const previousPlaced = previous ?? (legacy ? await legacyPlaced(root, legacy) : { files: [], dirs: [] });
    const previousFiles = new Set(previousPlaced.files);

    const stagingDir = join(core.paths.tempDir, `modloader-${ctx.jobId}-${piece.id}`);
    const extractDir = join(stagingDir, 'extract');
    const backupName = isCore ? spec.kind : `${spec.kind}-${piece.id}`;
    const placement = new Placement(root, join(stagingDir, 'backup'), join(root, LOADER_BACKUP_DIR, backupName));
    try {
        await rm(stagingDir, { recursive: true, force: true });
        ctx.progress(0.6, 'Extracting');
        try {
            await core.archives.extract(archive, extractDir, { signal: ctx.signal, onProgress: (f) => ctx.progress(0.6 + f * 0.15, 'Extracting') });
        } catch (error) {
            // A damaged cached download would fail every retry; drop it so the next attempt downloads again.
            if (AppError.from(error).code === 'ARCHIVE_INVALID') await rm(archive, { force: true });
            throw error;
        }
        ctx.throwIfCancelled();

        if (isCore && options.external) ctx.log(`${label} files not installed by the app were found; they will be overwritten`, 'warn');
        if (previous || legacy) ctx.log(`Replacing the previous ${label} install`);
        ctx.progress(0.8, 'Copying files');
        const carried = new Set<string>();
        const placeContext = { game, spec, job: ctx, placement, extractDir, previousFiles, carried, ...(isCore ? {} : { part: piece.id }) };
        await driver.place(placeContext);

        if (isCore) {
            ctx.progress(0.9, 'Applying settings');
            await applyPatches(core, game, spec, placement, stagingDir, label, ctx, previousFiles);
            await driver.finish?.(placeContext);
        }
        ctx.throwIfCancelled();

        // Files of the previous version that the new one does not have. They are moved into the staging
        // folder rather than deleted, so a failure before the record is written puts them back too.
        const placed = placement.result();
        const placedKeys = new Set(placed.files.map((f) => f.toLowerCase()));
        // What the driver carried to a new place goes too, also when the player had edited it (so without its recorded hash).
        const stale = [...new Set([...previousFiles, ...carried])].filter((file) => !placedKeys.has(file.toLowerCase()) && !driver.isProtected(game, file));
        const previousSums = previous?.sums;
        const staleSums = previousSums && carried.size > 0 ? Object.fromEntries(Object.entries(previousSums).filter(([file]) => !carried.has(file))) : previousSums;
        const { failed, kept } = await placement.removeStale(stale, staleSums);
        if (failed.length > 0) {
            ctx.log(`${failed.length} file(s) of the previous version could not be removed (is the game running?); uninstalling ${driver.label} removes them later`, 'warn');
        }
        for (const file of kept) ctx.log(`Kept ${file}: it changed since ${label} installed it`, 'warn');
        const oldDirs = legacy ? [...previousPlaced.dirs, ...relativeDirsOf(root, stale)] : previousPlaced.dirs;
        await removeEmptyDirs(root, [...oldDirs, ...placement.emptiedDirs()]);
        const stillThere = await Promise.all(
            previousPlaced.dirs.map(async (dir) => ((await stat(join(root, dir)).catch(() => null))?.isDirectory() ? dir : null)),
        );

        const sums = await placement.sums();
        for (const file of failed) {
            const sum = previousSums?.[file];
            if (sum) sums[file] = sum;
        }
        const record = (await readRecord(root)) ?? emptyRecord();
        const union = (...lists: string[][]) => [...new Set(lists.flat())].sort();
        setRecord(record, spec, piece, {
            files: union(placed.files, failed),
            dirs: union(placed.dirs, stillThere.filter((d): d is string => d !== null)),
            sums,
            installedVersion: source.version,
            installedFrom: source.from,
            installedAt: new Date().toISOString(),
            backups: [...(previous?.backups ?? []), ...placement.keptBackups()],
        });
        await writeRecord(root, record);
        if (legacy) await forgetLegacyRecord(root).catch((error: unknown) => ctx.log(`Could not update palhub.config.json: ${AppError.from(error).message}`, 'warn'));
        ctx.progress(1, 'Installed');
        ctx.log(`${label} installed`);
    } catch (error) {
        ctx.log(`Installing ${label} failed; restoring the files that were there before`, 'warn');
        await placement.rollback();
        throw error;
    } finally {
        await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);
    }
}

/**
 * Installs the loader, then each of its parts (e.g. DNA's per-game profile). With `only`, just that
 * part. A part that can't be downloaded right away (Nexus without Premium, and the link was for another
 * page) is skipped with a log line: the loader then shows it as missing, with its own Nexus button.
 */
export async function installLoader(core: InstallCore, game: ResolvedGame, spec: ModloaderSpec, driver: LoaderDriver, ctx: JobContext, options: InstallOptions = {}): Promise<void> {
    const parts: Piece[] = (spec.parts ?? []).map((part) => ({ id: part.id, label: part.name, sources: part.sources }));
    if (options.only) {
        const part = parts.find((p) => p.id === options.only);
        if (!part) throw new AppError('NOT_FOUND', `${driver.label} has no part "${options.only}" for ${game.name}.`);
        await installPiece(core, game, spec, driver, ctx, part, options);
        return;
    }
    await installPiece(core, game, spec, driver, ctx, { id: CORE, label: driver.label, sources: spec.sources }, options);
    for (const part of parts) {
        ctx.throwIfCancelled();
        try {
            await installPiece(core, game, spec, driver, ctx, part, options);
        } catch (error) {
            const appError = AppError.from(error);
            if (appError.code === 'CANCELLED') throw appError;
            ctx.log(`${part.label} was not installed: ${appError.message}`, 'warn');
        }
    }
}
