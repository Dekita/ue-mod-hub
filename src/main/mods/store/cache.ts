/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/store/cache.ts
* 
* Manages the cache of downloaded mod archives and its index file.
* 
* Archive cache, one folder per game (its config key):
*   <cacheDir>/<game>/mods/<modId>-<fileId>-<name>    Nexus downloads
*   <cacheDir>/<game>/mods/local-<hash>-<name>        archives the user installed from disk
*   <cacheDir>/<game>/loaders/<name>                  mod loader releases and their parts
*   <cacheDir>/uemodhub.cache.json                    what each file is (the index)
* Downloads in older layouts (0.11's archives/ and modloader/ folders, and the old app's files kept
* flat in the cache folder) are moved here once (migrateLayout); their old refs stay usable as aliases.
* 
*/
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { readFile, readdir, rename, rm, rmdir, stat, unlink, copyFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { dirname, join, relative } from 'node:path';
import { z } from 'zod';
import { AppError } from '@shared/errors';
import type { CachedArchive, ModloaderKind } from '@shared/types';
import type { DownloadProgress, DownloadService, LoaderArchiveQuery, Logger, NexusService } from '../../core';
import { checkEntryPath } from '../../archive/entry-path';
import { hashFile } from '../../base/fs';
import { WINDOWS_INVALID_CHARS, isWindowsReservedName } from '../../base/file-names';
import { mkdirTracked, resolveInside } from '../fsutil';
import { isInside } from '../../base/fs-paths';
import { writeFileAtomic } from '../../base/atomic-write';
import { toSlash } from '@shared/rel-path';
import { isFile as isRegularFile, walkTree } from '../../base/fs';
import { ARCHIVE_FILE } from '../../archive';

/** 0.11's layout: archives/<nexus slug>/…, archives/local/… and archives/index.json. */
const ARCHIVES_DIR = 'archives';
const OLD_INDEX_FILE = 'index.json';
/** 0.11's mod loader downloads: modloader/<kind>/<file>. */
const OLD_LOADER_DIR = 'modloader';
const INDEX_FILE = 'uemodhub.cache.json';
const MODS_DIR = 'mods';
const LOADERS_DIR = 'loaders';
const LOADER_PREFIX: Record<ModloaderKind, string> = { ue4ss: 'UE4SS', dna: 'DNA' };
/** A game's folder in the cache: its config key (made safe as a folder name). */
const gameFolder = (gameKey: string | null): string => safeFileName(gameKey ?? 'other', 'other');
const LEGACY_CACHE_INDEX = 'palhub.config.json';
/** What the old app's cache record is renamed to once the app has saved its own index (like the per-game record). */
const LEGACY_CACHE_INDEX_IMPORTED = 'palhub.config.json.imported';
const MAX_NAME_LENGTH = 120;

const indexEntrySchema = z.object({
    ref: z.string().min(1),
    fileName: z.string(),
    sizeBytes: z.number().int().nonnegative(),
    gameKey: z.string().nullable(),
    nexusSlug: z.string().nullable(),
    modId: z.number().int().positive().nullable(),
    fileId: z.number().int().positive().nullable(),
    addedAt: z.string(),
    /** A mod (or game config) archive, or a mod loader release / part. */
    kind: z.enum(['mod', 'loader']).default('mod'),
    loader: z.enum(['ue4ss', 'dna']).nullish(),
    /** The loader part (e.g. DNA's per-game profile); null for the loader itself. */
    part: z.string().nullish(),
    version: z.string().nullish(),
    /** Where a loader file came from (a Nexus file or a link); null when not known (moved from 0.11). */
    source: z.string().nullish(),
    /** Refs the archive had in older layouts; old mod records may still use them. */
    aliases: z.array(z.string()).default([]),
});
const indexSchema = z.object({ version: z.union([z.literal(1), z.literal(2)]), entries: z.array(indexEntrySchema) });
export type CacheIndexEntry = z.input<typeof indexEntrySchema>;
type IndexEntry = z.output<typeof indexEntrySchema>;

/** A game's installed loader or part, for moving 0.11's loader downloads and keeping them on clean-up. */
export interface LoaderInstall {
    gameKey: string;
    loader: ModloaderKind;
    part: string | null;
    version: string;
}

/** Makes an untrusted (Nexus- or user-provided) file name safe to use as one path segment on Windows. */
export function safeFileName(name: string, fallback = 'archive.zip'): string {
    const base = name.split(/[\\/]/).pop() ?? '';
    let clean = base.replace(new RegExp(WINDOWS_INVALID_CHARS.source, 'g'), '_').trim().replace(/[. ]+$/, '');
    if (clean === '' || /^\.+$/.test(clean)) clean = fallback;
    if (isWindowsReservedName(clean)) clean = `_${clean}`;
    if (clean.length > MAX_NAME_LENGTH) {
        const dot = clean.lastIndexOf('.');
        const ext = dot > 0 && clean.length - dot <= 10 ? clean.slice(dot) : '';
        clean = `${clean.slice(0, MAX_NAME_LENGTH - ext.length).replace(/[. ]+$/, '')}${ext}`;
    }
    return clean;
}

export const cacheIdFor = (ref: string): string => createHash('sha1').update(ref.toLowerCase()).digest('hex').slice(0, 16);

async function sizeOf(path: string): Promise<number | null> {
    try {
        const info = await stat(path);
        return info.isFile() ? info.size : null;
    } catch {
        return null;
    }
}

/** Copies `from` to `to` through `<to>.part` and a rename, checking the copied size. */
async function copyAtomic(from: string, to: string, expectedSize: number, signal?: AbortSignal): Promise<void> {
    const part = `${to}.part`;
    try {
        await pipeline(createReadStream(from), createWriteStream(part), { signal });
        const copied = await sizeOf(part);
        if (copied !== expectedSize) throw new AppError('IO', `The archive copy is incomplete (${copied ?? 0} of ${expectedSize} bytes)`);
        await rename(part, to);
    } catch (error) {
        await unlink(part).catch(() => undefined);
        if (signal?.aborted) throw new AppError('CANCELLED', 'Cancelled', { cause: error });
        throw error instanceof AppError ? error : new AppError('IO', 'Could not copy the archive into the cache', { cause: error });
    }
}

/** Every regular file under `dir` (links followed); what vanishes while listing is skipped. */
async function walkFiles(dir: string): Promise<string[]> {
    return (await walkTree(dir, { skipErrors: true })).filter((item) => item.info.isFile()).map((item) => item.abs);
}

export interface NexusArchiveRequest {
    gameKey: string;
    nexusSlug: string;
    modId: number;
    fileId: number;
    /** Untrusted file name reported by Nexus. */
    fileName: string;
    nxm?: { key: string; expires: number };
    signal?: AbortSignal;
    onProgress?: (progress: DownloadProgress) => void;
}

export interface CachedRef {
    ref: string;
    fileName: string;
    absPath: string;
}

/** A cached archive pinned for an install in progress: clean-up leaves it alone until `release()`. */
export interface PinnedRef extends CachedRef {
    release: () => void;
}

/**
 * One download shared by every job that wants the same archive. It has its own abort controller:
 * it is only cancelled once every job waiting for it has been cancelled.
 */
interface Flight {
    promise: Promise<CachedRef>;
    controller: AbortController;
    waiters: number;
    /** Progress callbacks of the jobs waiting for it. */
    listeners: Set<(progress: DownloadProgress) => void>;
}

const cancelled = (): AppError => new AppError('CANCELLED', 'Cancelled');

/** Folder names directly under `dir` (none when it is missing). */
async function subfolders(dir: string): Promise<string[]> {
    try {
        return (await readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
    } catch {
        return [];
    }
}

/** Removes `dir` and the folders in it when they hold no files (deepest first). */
async function removeEmptyDirs(dir: string): Promise<void> {
    for (const sub of await subfolders(dir)) await removeEmptyDirs(join(dir, sub));
    await rmdir(dir).catch(() => undefined);
}

/** True when a loader file name carries this version ("UE4SS_v3.0.1.zip" and "v3.0.1" or "3.0.1"). */
function matchesVersion(fileName: string, version: string): boolean {
    const bare = version.trim().replace(/^v/i, '').toLowerCase();
    return bare.length > 0 && fileName.toLowerCase().includes(bare);
}

export class ArchiveCache {
    private queue: Promise<unknown> = Promise.resolve();
    /** Downloads in progress by ref, so two jobs never write the same file. */
    private readonly inFlight = new Map<string, Flight>();
    /**
     * Refs (lower-cased) an install is using, with a count. An install caches its archive before
     * the manifest records it, so clean-up must not judge "unused" from the manifests alone.
     */
    private readonly pins = new Map<string, number>();
    /** Old flat names (lower-cased) of archives moved into archives/, to their refs now (from the index). */
    private aliases = new Map<string, string>();

    constructor(
        private readonly deps: {
            cacheDir: () => string;
            nexus: Pick<NexusService, 'getDownloadUrl'>;
            downloads: Pick<DownloadService, 'toFile'>;
            logger: Logger;
        },
    ) {}

    private get root(): string {
        return this.deps.cacheDir();
    }

/** A ref as it is now: an old flat name the archive was moved from becomes its new ref. */
    resolveRef(ref: string): string {
        return this.aliases.get(ref.toLowerCase()) ?? ref;
    }

    /** Absolute path of a cache-relative ref (old flat names included); refuses anything outside the cache dir. */
    absPath(ref: string): string {
        return resolveInside(this.root, this.resolveRef(ref));
    }

    async exists(ref: string): Promise<boolean> {
        try {
            if (!this.aliases.size) await this.readIndex();
            return await isRegularFile(this.absPath(ref));
        } catch {
            return false;
        }
    }

    private indexPath(): string {
        return join(this.root, INDEX_FILE);
    }

    private async readIndexFile(path: string): Promise<IndexEntry[]> {
        try {
            const parsed = indexSchema.safeParse(JSON.parse(await readFile(path, 'utf8')));
            return parsed.success ? parsed.data.entries : [];
        } catch {
            return [];
        }
    }

    private async readIndex(): Promise<IndexEntry[]> {
        const entries = await this.readIndexFile(this.indexPath());
        this.aliases = new Map(entries.flatMap((e) => e.aliases.map((alias) => [alias.toLowerCase(), e.ref] as const)));
        return entries;
    }

    /** Serialises read-modify-write of the index. */
    private mutateIndex(change: (entries: IndexEntry[]) => IndexEntry[]): Promise<void> {
        const run = this.queue.then(async () => {
            const next = change(await this.readIndex());
            await mkdirTracked(this.root);
            await writeFileAtomic(this.indexPath(), `${JSON.stringify({ version: 2, entries: next }, null, 2)}\n`);
            this.aliases = new Map(next.flatMap((e) => e.aliases.map((alias) => [alias.toLowerCase(), e.ref] as const)));
            await this.renameLegacyIndex();
        });
        this.queue = run.catch(() => undefined);
        return run;
    }

    private register(input: CacheIndexEntry): Promise<void> {
        const entry = indexEntrySchema.parse(input);
        const key = entry.ref.toLowerCase();
        return this.mutateIndex((entries) => [...entries.filter((e) => e.ref.toLowerCase() !== key), entry]);
    }

    /** Cached archive for a Nexus file, if present (new layout, then the old flat layout). */
    async findNexus(nexusSlug: string, modId: number, fileId: number, fileName?: string): Promise<CachedRef | null> {
        for (const entry of await this.readIndex()) {
            if (entry.kind === 'mod' && entry.nexusSlug === nexusSlug && entry.modId === modId && entry.fileId === fileId && (await this.exists(entry.ref))) {
                return { ref: entry.ref, fileName: entry.fileName, absPath: this.absPath(entry.ref) };
            }
        }
        if (fileName) {
            const flat = safeFileName(fileName);
            if (flat === fileName.split(/[\\/]/).pop() && (await this.exists(flat))) return { ref: flat, fileName: flat, absPath: this.absPath(flat) };
        }
        return null;
    }

    /** Pins `ref` so clean-up keeps it; the returned function (safe to call twice) unpins it. */
    pin(ref: string): () => void {
        const key = this.resolveRef(ref).toLowerCase();
        this.pins.set(key, (this.pins.get(key) ?? 0) + 1);
        let released = false;
        return () => {
            if (released) return;
            released = true;
            const n = (this.pins.get(key) ?? 1) - 1;
            if (n <= 0) this.pins.delete(key);
            else this.pins.set(key, n);
        };
    }

    isPinned(ref: string): boolean {
        return this.pins.has(this.resolveRef(ref).toLowerCase());
    }

    /** Runs `fn` with `ref` pinned (re-installs from the cache, which extract the archive). */
    async withPin<T>(ref: string, fn: () => Promise<T>): Promise<T> {
        const release = this.pin(ref);
        try {
            return await fn();
        } finally {
            release();
        }
    }

    private pinned(ref: CachedRef): PinnedRef {
        return { ...ref, release: this.pin(ref.ref) };
    }

    /**
     * Returns the cached archive, downloading it first when needed, pinned until the caller
     * releases it (once the install that uses it has finished).
     */
    async ensureNexus(request: NexusArchiveRequest): Promise<PinnedRef> {
        const fileName = safeFileName(request.fileName);
        const ref = `${gameFolder(request.gameKey)}/${MODS_DIR}/${safeFileName(`${request.modId}-${request.fileId}-${fileName}`)}`;
        // Pinned before anything is awaited, so clean-up never sees the new file unpinned.
        const release = this.pin(ref);
        try {
            const found = await this.findNexus(request.nexusSlug, request.modId, request.fileId, request.fileName);
            if (found) {
                const result = this.pinned(found);
                release();
                if (found.ref === fileName) {
                    await this.register(this.entryFor(found.ref, found.fileName, (await stat(found.absPath)).size, request)).catch((error: unknown) => {
                        result.release();
                        throw error;
                    });
                }
                return result;
            }
            return { ...(await this.joinDownload(ref, fileName, request)), release };
        } catch (error) {
            release();
            throw error;
        }
    }

    /** Waits for the shared download of `ref`, starting it when none is running. */
    private async joinDownload(ref: string, fileName: string, request: NexusArchiveRequest): Promise<CachedRef> {
        const key = ref.toLowerCase();
        let flight = this.inFlight.get(key);
        // A download everyone gave up on is still winding down: let it finish before starting again.
        while (flight?.controller.signal.aborted) {
            await flight.promise.catch(() => undefined);
            flight = this.inFlight.get(key);
        }
        if (!flight) {
            const controller = new AbortController();
            const listeners = new Set<(progress: DownloadProgress) => void>();
            const started: Flight = { controller, listeners, waiters: 0, promise: Promise.resolve(null as unknown as CachedRef) };
            started.promise = this.download(ref, fileName, {
                ...request,
                signal: controller.signal,
                onProgress: (progress) => {
                    for (const listener of listeners) listener(progress);
                },
            }).finally(() => {
                if (this.inFlight.get(key) === started) this.inFlight.delete(key);
            });
            this.inFlight.set(key, started);
            flight = started;
        }
        return this.wait(flight, request);
    }

    /** Resolves with the flight's result, or rejects with CANCELLED as soon as this caller's own signal aborts. */
    private wait(flight: Flight, request: NexusArchiveRequest): Promise<CachedRef> {
        const { signal, onProgress } = request;
        if (signal?.aborted) {
            if (flight.waiters === 0) flight.controller.abort();
            return Promise.reject(cancelled());
        }
        flight.waiters++;
        if (onProgress) flight.listeners.add(onProgress);
        return new Promise<CachedRef>((resolve, reject) => {
            let left = false;
            const leave = (): void => {
                if (left) return;
                left = true;
                flight.waiters--;
                if (onProgress) flight.listeners.delete(onProgress);
                signal?.removeEventListener('abort', onAbort);
            };
            const onAbort = (): void => {
                leave();
                if (flight.waiters === 0) flight.controller.abort();
                reject(cancelled());
            };
            signal?.addEventListener('abort', onAbort, { once: true });
            flight.promise.then(
                (value) => {
                    leave();
                    resolve(value);
                },
                (error: unknown) => {
                    leave();
                    reject(error);
                },
            );
        });
    }

    private async download(ref: string, fileName: string, request: NexusArchiveRequest): Promise<CachedRef> {
        const absPath = this.absPath(ref);
        await mkdirTracked(dirname(absPath));
        const url = await this.deps.nexus.getDownloadUrl(request.nexusSlug, request.modId, request.fileId, request.nxm);
        this.deps.logger.info(`downloading ${request.nexusSlug} mod ${request.modId} file ${request.fileId}`);
        const { sizeBytes } = await this.deps.downloads.toFile(url, absPath, { signal: request.signal, onProgress: request.onProgress });
        await this.register(this.entryFor(ref, fileName, sizeBytes, request));
        return { ref, fileName, absPath };
    }

    private entryFor(ref: string, fileName: string, sizeBytes: number, request: NexusArchiveRequest): CacheIndexEntry {
        return {
            ref,
            fileName,
            sizeBytes,
            gameKey: request.gameKey,
            nexusSlug: request.nexusSlug,
            modId: request.modId,
            fileId: request.fileId,
            addedAt: new Date().toISOString(),
        };
    }

    /**
     * Copies an archive the user picked into the cache (read-only on the source) so enable/repair
     * keep working. Pinned until the caller releases it. The copy goes to a `.part` file first, so
     * a cancelled or failed copy never leaves a truncated archive that later installs would reuse.
     */
    async addLocal(sourcePath: string, gameKey: string, signal?: AbortSignal): Promise<PinnedRef> {
        const { sha1, size } = await hashFile(sourcePath, signal);
        const fileName = safeFileName(sourcePath);
        const ref = `${gameFolder(gameKey)}/${MODS_DIR}/${safeFileName(`local-${sha1.slice(0, 12)}-${fileName}`)}`;
        const absPath = this.absPath(ref);
        const release = this.pin(ref);
        try {
            if ((await sizeOf(absPath)) !== size) {
                await mkdirTracked(dirname(absPath));
                await copyAtomic(sourcePath, absPath, size, signal);
            }
            await this.register({ ref, fileName, sizeBytes: size, gameKey, nexusSlug: null, modId: null, fileId: null, addedAt: new Date().toISOString() });
            return { ref, fileName, absPath, release };
        } catch (error) {
            release();
            throw error;
        }
    }

/**
     * After the first save of the app's own index, the old app's record is renamed to
     * palhub.config.json.imported. It is still read from there (see legacyFlatNames): it is the only
     * record of which mod each archive the old app left in the cache belongs to.
     */
    private async renameLegacyIndex(): Promise<void> {
        const legacy = join(this.root, LEGACY_CACHE_INDEX);
        if (await isRegularFile(legacy)) await rename(legacy, join(this.root, LEGACY_CACHE_INDEX_IMPORTED)).catch(() => undefined);
    }

    /** Archive file names the old app recorded in `<cacheDir>/palhub.config.json` (or its renamed copy), flat layout. */
    private async legacyFlatNames(): Promise<Map<string, { gameKey: string; modId: number | null; fileId: number | null }>> {
        const names = new Map<string, { gameKey: string; modId: number | null; fileId: number | null }>();
        let value: unknown;
        try {
            const file = (await isRegularFile(join(this.root, LEGACY_CACHE_INDEX))) ? LEGACY_CACHE_INDEX : LEGACY_CACHE_INDEX_IMPORTED;
            value = JSON.parse(await readFile(join(this.root, file), 'utf8'));
        } catch {
            return names;
        }
        if (!value || typeof value !== 'object') return names;
        for (const [gameId, mods] of Object.entries(value as Record<string, unknown>)) {
            if (gameId === 'ue4ss' || !mods || typeof mods !== 'object') continue;
            for (const [modId, files] of Object.entries(mods as Record<string, unknown>)) {
                if (!files || typeof files !== 'object') continue;
                for (const [fileId, file] of Object.entries(files as Record<string, unknown>)) {
                    const zip = (file as { zip?: unknown } | null)?.zip;
                    if (typeof zip !== 'string') continue;
                    const checked = checkEntryPath(zip);
                    if (checked.ok && !checked.path.includes('/')) {
                        names.set(checked.path, { gameKey: gameId, modId: Number(modId) || null, fileId: Number(fileId) || null });
                    }
                }
            }
        }
        return names;
    }

    /**
     * Every archive this app owns: indexed entries, files under archives/ and the old app's
     * recorded flat archives. Unrelated files in the cache folder are never listed.
     */
    private async listWithRefs(inUse: ReadonlyMap<string, string[]>): Promise<(CachedArchive & { ref: string })[]> {
        const byRef = new Map<string, CachedArchive & { ref: string }>();
        const indexed = new Map((await this.readIndex()).map((e) => [e.ref.toLowerCase(), e]));
        const add = async (listed: string, meta: Partial<CacheIndexEntry>): Promise<void> => {
            // An old flat name of a moved archive is the same archive as its new ref.
            const ref = this.resolveRef(listed);
            const key = ref.toLowerCase();
            if (byRef.has(key)) return;
            let info;
            try {
                info = await stat(this.absPath(ref));
            } catch {
                return;
            }
            if (!info.isFile()) return;
            byRef.set(key, {
                ref,
                id: cacheIdFor(ref),
                fileName: meta.fileName ?? ref.slice(ref.lastIndexOf('/') + 1),
                sizeBytes: info.size,
                gameKey: meta.gameKey ?? null,
                modId: meta.modId ?? null,
                fileId: meta.fileId ?? null,
                // Mod records may still name a moved archive by its old flat name.
                kind: meta.kind ?? 'mod',
                loader: meta.loader ?? null,
                version: meta.version ?? null,
                // Mod records may still name a moved archive by its old ref.
                inUseBy: inUse.get(key) ?? (meta.aliases ?? []).flatMap((alias) => inUse.get(alias.toLowerCase()) ?? []),
                modifiedAt: info.mtime.toISOString(),
            });
        };
        for (const entry of indexed.values()) await add(entry.ref, entry);
        // Files in the game folders' mods/ and loaders/ that the index does not know (it was lost).
        for (const game of await subfolders(this.root)) {
            for (const kind of [MODS_DIR, LOADERS_DIR]) {
                const dir = join(this.root, game, kind);
                for (const file of await walkFiles(dir)) {
                    if (!ARCHIVE_FILE.test(file) || !isInside(dir, file)) continue;
                    const ref = `${game}/${kind}/${toSlash(relative(dir, file))}`;
                    await add(ref, indexed.get(ref.toLowerCase()) ?? { gameKey: game, kind: kind === LOADERS_DIR ? 'loader' : 'mod' });
                }
            }
        }
        // Not moved yet (still in use when the layout was moved): 0.11's archives/ folder.
        const archivesRoot = join(this.root, ARCHIVES_DIR);
        for (const file of await walkFiles(archivesRoot)) {
            if (!ARCHIVE_FILE.test(file) || !isInside(archivesRoot, file)) continue;
            await add(`${ARCHIVES_DIR}/${toSlash(relative(archivesRoot, file))}`, {});
        }
        for (const [name, meta] of await this.legacyFlatNames()) await add(name, meta);
        return [...byRef.values()].sort((a, b) => a.fileName.localeCompare(b.fileName));
    }

// ───────────────────────────── mod loaders ─────────────────────────────

    /** The cached file for a loader release or part, when one matching every detail is there. */
    async findLoader(query: LoaderArchiveQuery): Promise<CachedRef | null> {
        for (const entry of await this.readIndex()) {
            if (entry.kind !== 'loader' || entry.gameKey !== query.gameKey || entry.loader !== query.loader || (entry.part ?? null) !== query.part) continue;
            if (entry.version !== query.version || (entry.source && entry.source !== query.source)) continue;
            if (await this.exists(entry.ref)) return { ref: entry.ref, fileName: entry.fileName, absPath: this.absPath(entry.ref) };
        }
        return null;
    }

    /**
     * Where a loader download goes: <game>/loaders/<name>, the name led by the loader's own name
     * (DNA-Config.zip for DNA's "Config.zip") so two loaders' files can never overwrite each other.
     */
    loaderTarget(query: LoaderArchiveQuery, fileName: string): CachedRef {
        let name = safeFileName(fileName);
        if (!name.toLowerCase().startsWith(query.loader)) name = safeFileName(`${LOADER_PREFIX[query.loader]}-${name}`);
        const ref = `${gameFolder(query.gameKey)}/${LOADERS_DIR}/${name}`;
        return { ref, fileName, absPath: this.absPath(ref) };
    }

    /** Records a downloaded loader file (it replaces an older file of the same name). */
    async registerLoader(query: LoaderArchiveQuery, target: CachedRef): Promise<void> {
        const size = (await sizeOf(target.absPath)) ?? 0;
        await this.register({
            ref: target.ref,
            fileName: target.fileName,
            sizeBytes: size,
            gameKey: query.gameKey,
            nexusSlug: null,
            modId: null,
            fileId: null,
            addedAt: new Date().toISOString(),
            kind: 'loader',
            loader: query.loader,
            part: query.part,
            version: query.version,
            source: query.source,
        });
    }

    /** Refs of the loader files games have installed now (kept by clean-up, needed to reinstall). */
    async loaderRefsInUse(installs: readonly LoaderInstall[]): Promise<string[]> {
        return (await this.readIndex())
            .filter((e) => e.kind === 'loader' && installs.some((i) => i.gameKey === e.gameKey && i.loader === e.loader && i.part === (e.part ?? null) && i.version === e.version))
            .map((e) => e.ref);
    }

    // ───────────────────────────── older layouts ─────────────────────────────

    /** Moves (or, when `copy`, copies) a file within the cache folder and records it under its new ref. */
    private async relocate(from: string, entry: CacheIndexEntry, copy = false): Promise<boolean> {
        // Moved already: the old name now leads to the moved file, which must never be treated as a duplicate.
        if (this.resolveRef(from) !== from) return false;
        const fromAbs = resolveInside(this.root, from);
        if (fromAbs.toLowerCase() === this.absPath(entry.ref).toLowerCase()) return false;
        const size = await sizeOf(fromAbs);
        if (size === null || this.isPinned(from)) return false;
        const to = this.absPath(entry.ref);
        try {
            if ((await sizeOf(to)) === size) {
                if (!copy) await unlink(fromAbs); // the same file is already there
            } else {
                await mkdirTracked(dirname(to));
                await (copy ? copyFile(fromAbs, to) : rename(fromAbs, to));
            }
            const aliases = copy ? [] : [...new Set([...(entry.aliases ?? []), from])];
            await this.register({ ...entry, sizeBytes: size, aliases });
            return true;
        } catch (error) {
            this.deps.logger.warn(`could not move ${from} into the cache's game folders`, error);
            return false;
        }
    }

    /**
     * Moves downloads in older layouts into the game folders, once (later runs find nothing to move):
     * - 0.11: archives/<nexus slug>/… and archives/local/… (with archives/index.json), and
     *   modloader/<kind>/<file> (copied to each game that has that version installed, matched by its
     *   file name, then the folder is removed: loader releases can always be downloaded again).
     * - The old app: archives kept flat in the cache folder and listed in its palhub.config.json.
     * Returns old ref (lower-cased) → new ref for the mod archives moved, so mod records can follow.
     * `gameOfSlug` gives the game key of a Nexus slug, `loaders` what each game has installed.
     */
    async migrateLayout(gameOfSlug: (slug: string) => string | null, loaders: readonly LoaderInstall[]): Promise<Map<string, string>> {
        const moved = new Map<string, string>();
        const now = new Date().toISOString();
        // Knows the old names of files moved before (a later start), so they are never moved again.
        await this.readIndex();
        const track = (from: string, to: string): void => void moved.set(from.toLowerCase(), to);

        // 0.11's archives/ folder.
        const archivesRoot = join(this.root, ARCHIVES_DIR);
        const oldIndex = new Map((await this.readIndexFile(join(archivesRoot, OLD_INDEX_FILE))).map((e) => [e.ref.toLowerCase(), e]));
        for (const file of await walkFiles(archivesRoot)) {
            if (!ARCHIVE_FILE.test(file) || !isInside(archivesRoot, file)) continue;
            const from = `${ARCHIVES_DIR}/${toSlash(relative(archivesRoot, file))}`;
            const parts = from.split('/');
            if (parts.length !== 3) continue;
            const [, folder = '', name = ''] = parts;
            const known = oldIndex.get(from.toLowerCase());
            const local = folder.toLowerCase() === 'local';
            const gameKey = known?.gameKey ?? (local ? null : gameOfSlug(folder));
            const ref = `${gameFolder(gameKey ?? (local ? null : folder))}/${MODS_DIR}/${safeFileName(local ? `local-${name}` : name)}`;
            const entry: CacheIndexEntry = {
                ref,
                fileName: known?.fileName ?? name,
                sizeBytes: 0,
                gameKey: gameKey ?? null,
                nexusSlug: known?.nexusSlug ?? (local ? null : folder),
                modId: known?.modId ?? null,
                fileId: known?.fileId ?? null,
                addedAt: known?.addedAt ?? now,
            };
            if (await this.relocate(from, entry)) track(from, ref);
        }
        await unlink(join(archivesRoot, OLD_INDEX_FILE)).catch(() => undefined);
        await removeEmptyDirs(archivesRoot);

        // The old app's flat archives.
        for (const [name, meta] of await this.legacyFlatNames()) {
            const file = meta.modId && meta.fileId ? `${meta.modId}-${meta.fileId}-${name}` : name;
            const ref = `${gameFolder(meta.gameKey)}/${MODS_DIR}/${safeFileName(file)}`;
            const entry: CacheIndexEntry = { ref, fileName: name, sizeBytes: 0, gameKey: meta.gameKey, nexusSlug: null, modId: meta.modId, fileId: meta.fileId, addedAt: now };
            if (await this.relocate(name, entry)) track(name, ref);
        }

        // 0.11's shared mod loader downloads.
        const loaderRoot = join(this.root, OLD_LOADER_DIR);
        for (const file of await walkFiles(loaderRoot)) {
            const from = `${OLD_LOADER_DIR}/${toSlash(relative(loaderRoot, file))}`;
            const [, kind = '', name = ''] = from.split('/');
            for (const install of loaders) {
                if (install.loader !== kind || !matchesVersion(name, install.version)) continue;
                const query: LoaderArchiveQuery = { ...install, source: '' };
                const target = this.loaderTarget(query, name);
                const entry: CacheIndexEntry = { ref: target.ref, fileName: name, sizeBytes: 0, gameKey: install.gameKey, nexusSlug: null, modId: null, fileId: null, addedAt: now, kind: 'loader', loader: install.loader, part: install.part, version: install.version, source: null };
                await this.relocate(from, entry, true);
            }
        }
        await rm(loaderRoot, { recursive: true, force: true }).catch(() => undefined);
        return moved;
    }

    /** `inUse` maps lower-cased refs to the mod keys installed from them. */
    async list(inUse: ReadonlyMap<string, string[]>): Promise<CachedArchive[]> {
        return (await this.listWithRefs(inUse)).map(({ ref: _ref, ...archive }) => archive);
    }

    /** Ref of a listed archive by its opaque id. */
    async refForId(id: string): Promise<string | null> {
        return (await this.listWithRefs(new Map())).find((a) => a.id === id)?.ref ?? null;
    }

    /** Deletes listed archives (of one game, with `gameKey`) whose ref is not in `inUse` and that no install has pinned; returns bytes freed. */
    async deleteUnused(inUse: ReadonlyMap<string, string[]>, gameKey?: string): Promise<number> {
        let freed = 0;
        for (const archive of await this.listWithRefs(inUse)) {
            if (archive.inUseBy.length > 0 || this.isPinned(archive.ref)) continue;
            if (gameKey !== undefined && archive.gameKey !== gameKey) continue;
            freed += await this.delete(archive.ref).catch((error: unknown) => {
                // Pinned since it was listed: an install just started using it.
                if (AppError.from(error).code === 'BUSY') return 0;
                throw error;
            });
        }
        return freed;
    }

    /** Deletes one archive; refuses (BUSY) while an install is using it. */
    async delete(ref: string): Promise<number> {
        const absPath = this.absPath(ref);
        let size = 0;
        try {
            size = (await stat(absPath)).size;
            // Checked right before the unlink: a pin taken while stat ran still counts.
            if (this.isPinned(ref)) throw new AppError('BUSY', 'This archive is being used by an install in progress');
            await unlink(absPath);
        } catch (error) {
            if (error instanceof AppError) throw error;
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new AppError('IO', 'Could not delete the cached archive', { cause: error });
        }
        const key = ref.toLowerCase();
        await this.mutateIndex((entries) => entries.filter((e) => e.ref.toLowerCase() !== key));
        return size;
    }
}
