/**
 * Archive cache: `<cacheDir>/archives/<nexusSlug>/<modId>-<fileId>-<name>` for Nexus downloads,
 * `<cacheDir>/archives/local/<hash>-<name>` for archives the user installed from disk, plus an
 * index JSON. Archives cached flat by the old app (`<cacheDir>/<file_name>`) are reused in place.
 */
import { createHash } from 'node:crypto';
import { copyFile, readdir, readFile, stat, unlink } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { z } from 'zod';
import { AppError } from '@shared/errors';
import type { CachedArchive } from '@shared/types';
import type { DownloadProgress, DownloadService, Logger, NexusService } from '../core';
import { checkEntryPath } from '../archive/entry-path';
import { hashFile, isInside, mkdirTracked, resolveInside, toSlash, writeFileAtomic } from './fsutil';

const ARCHIVES_DIR = 'archives';
const INDEX_FILE = 'index.json';
const LEGACY_CACHE_INDEX = 'palhub.config.json';
const ARCHIVE_EXTENSIONS = /\.(zip|7z|rar)$/i;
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
});
const indexSchema = z.object({ version: z.literal(1), entries: z.array(indexEntrySchema) });
export type CacheIndexEntry = z.infer<typeof indexEntrySchema>;

/** Makes an untrusted (Nexus- or user-provided) file name safe to use as one path segment on Windows. */
export function safeFileName(name: string, fallback = 'archive.zip'): string {
    const base = name.split(/[\\/]/).pop() ?? '';
    let clean = base.replace(/[<>:"|?*\u0000-\u001f]/g, '_').trim().replace(/[. ]+$/, '');
    if (clean === '' || /^\.+$/.test(clean)) clean = fallback;
    const stem = clean.split('.')[0] ?? '';
    if (/^(con|prn|aux|nul|com\d|lpt\d|conin\$|conout\$)$/i.test(stem)) clean = `_${clean}`;
    if (clean.length > MAX_NAME_LENGTH) {
        const dot = clean.lastIndexOf('.');
        const ext = dot > 0 && clean.length - dot <= 10 ? clean.slice(dot) : '';
        clean = `${clean.slice(0, MAX_NAME_LENGTH - ext.length).replace(/[. ]+$/, '')}${ext}`;
    }
    return clean;
}

export const cacheIdFor = (ref: string): string => createHash('sha1').update(ref.toLowerCase()).digest('hex').slice(0, 16);

async function isRegularFile(path: string): Promise<boolean> {
    try {
        return (await stat(path)).isFile();
    } catch {
        return false;
    }
}

async function walkFiles(dir: string): Promise<string[]> {
    const out: string[] = [];
    let names: string[];
    try {
        names = await readdir(dir);
    } catch {
        return out;
    }
    for (const name of names) {
        const full = join(dir, name);
        try {
            const info = await stat(full);
            if (info.isDirectory()) out.push(...(await walkFiles(full)));
            else if (info.isFile()) out.push(full);
        } catch {
            // vanished while listing
        }
    }
    return out;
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

export class ArchiveCache {
    private queue: Promise<unknown> = Promise.resolve();
    /** Downloads in progress by ref, so two jobs never write the same file. */
    private readonly inFlight = new Map<string, Promise<CachedRef>>();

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

    /** Absolute path of a cache-relative ref; refuses anything outside the cache dir. */
    absPath(ref: string): string {
        return resolveInside(this.root, ref);
    }

    async exists(ref: string): Promise<boolean> {
        try {
            return await isRegularFile(this.absPath(ref));
        } catch {
            return false;
        }
    }

    private indexPath(): string {
        return join(this.root, ARCHIVES_DIR, INDEX_FILE);
    }

    private async readIndex(): Promise<CacheIndexEntry[]> {
        try {
            const parsed = indexSchema.safeParse(JSON.parse(await readFile(this.indexPath(), 'utf8')));
            return parsed.success ? parsed.data.entries : [];
        } catch {
            return [];
        }
    }

    /** Serialises read-modify-write of the index. */
    private mutateIndex(change: (entries: CacheIndexEntry[]) => CacheIndexEntry[]): Promise<void> {
        const run = this.queue.then(async () => {
            const next = change(await this.readIndex());
            await writeFileAtomic(this.indexPath(), `${JSON.stringify({ version: 1, entries: next }, null, 2)}\n`);
        });
        this.queue = run.catch(() => undefined);
        return run;
    }

    private register(entry: CacheIndexEntry): Promise<void> {
        const key = entry.ref.toLowerCase();
        return this.mutateIndex((entries) => [...entries.filter((e) => e.ref.toLowerCase() !== key), entry]);
    }

    /** Cached archive for a Nexus file, if present (new layout, then the old flat layout). */
    async findNexus(nexusSlug: string, modId: number, fileId: number, fileName?: string): Promise<CachedRef | null> {
        for (const entry of await this.readIndex()) {
            if (entry.nexusSlug === nexusSlug && entry.modId === modId && entry.fileId === fileId && (await this.exists(entry.ref))) {
                return { ref: entry.ref, fileName: entry.fileName, absPath: this.absPath(entry.ref) };
            }
        }
        if (fileName) {
            const flat = safeFileName(fileName);
            if (flat === fileName.split(/[\\/]/).pop() && (await this.exists(flat))) return { ref: flat, fileName: flat, absPath: this.absPath(flat) };
        }
        return null;
    }

    /** Returns the cached archive, downloading it first when needed. */
    async ensureNexus(request: NexusArchiveRequest): Promise<CachedRef> {
        const found = await this.findNexus(request.nexusSlug, request.modId, request.fileId, request.fileName);
        if (found) {
            if (found.ref === safeFileName(request.fileName)) {
                await this.register(this.entryFor(found.ref, found.fileName, (await stat(found.absPath)).size, request));
            }
            return found;
        }
        const fileName = safeFileName(request.fileName);
        const slug = safeFileName(request.nexusSlug, 'game');
        const ref = `${ARCHIVES_DIR}/${slug}/${request.modId}-${request.fileId}-${fileName}`;
        const key = ref.toLowerCase();
        const pending = this.inFlight.get(key);
        if (pending) return pending;
        const download = this.download(ref, fileName, request).finally(() => this.inFlight.delete(key));
        this.inFlight.set(key, download);
        return download;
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

    /** Copies an archive the user picked into the cache (read-only on the source) so enable/repair keep working. */
    async addLocal(sourcePath: string, gameKey: string, signal?: AbortSignal): Promise<CachedRef> {
        const { sha1, size } = await hashFile(sourcePath, signal);
        const fileName = safeFileName(sourcePath);
        const ref = `${ARCHIVES_DIR}/local/${sha1.slice(0, 12)}-${fileName}`;
        const absPath = this.absPath(ref);
        if (!(await isRegularFile(absPath))) {
            await mkdirTracked(dirname(absPath));
            await copyFile(sourcePath, absPath);
        }
        await this.register({ ref, fileName, sizeBytes: size, gameKey, nexusSlug: null, modId: null, fileId: null, addedAt: new Date().toISOString() });
        return { ref, fileName, absPath };
    }

    /** Archive file names the old app recorded in `<cacheDir>/palhub.config.json` (flat layout). */
    private async legacyFlatNames(): Promise<Map<string, { modId: number | null; fileId: number | null }>> {
        const names = new Map<string, { modId: number | null; fileId: number | null }>();
        let value: unknown;
        try {
            value = JSON.parse(await readFile(join(this.root, LEGACY_CACHE_INDEX), 'utf8'));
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
                        names.set(checked.path, { modId: Number(modId) || null, fileId: Number(fileId) || null });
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
        const add = async (ref: string, meta: Partial<CacheIndexEntry>): Promise<void> => {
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
                inUseBy: inUse.get(key) ?? [],
                modifiedAt: info.mtime.toISOString(),
            });
        };
        for (const entry of indexed.values()) await add(entry.ref, entry);
        const archivesRoot = join(this.root, ARCHIVES_DIR);
        for (const file of await walkFiles(archivesRoot)) {
            if (!ARCHIVE_EXTENSIONS.test(file) || !isInside(archivesRoot, file)) continue;
            const ref = `${ARCHIVES_DIR}/${toSlash(relative(archivesRoot, file))}`;
            await add(ref, indexed.get(ref.toLowerCase()) ?? {});
        }
        for (const [name, meta] of await this.legacyFlatNames()) await add(name, meta);
        return [...byRef.values()].sort((a, b) => a.fileName.localeCompare(b.fileName));
    }

    /** `inUse` maps lower-cased refs to the mod keys installed from them. */
    async list(inUse: ReadonlyMap<string, string[]>): Promise<CachedArchive[]> {
        return (await this.listWithRefs(inUse)).map(({ ref: _ref, ...archive }) => archive);
    }

    /** Ref of a listed archive by its opaque id. */
    async refForId(id: string): Promise<string | null> {
        return (await this.listWithRefs(new Map())).find((a) => a.id === id)?.ref ?? null;
    }

    /** Deletes listed archives whose ref is not in `inUse`; returns bytes freed. */
    async deleteUnused(inUse: ReadonlyMap<string, string[]>): Promise<number> {
        let freed = 0;
        for (const archive of await this.listWithRefs(inUse)) {
            if (archive.inUseBy.length === 0) freed += await this.delete(archive.ref);
        }
        return freed;
    }

    async delete(ref: string): Promise<number> {
        const absPath = this.absPath(ref);
        let size = 0;
        try {
            size = (await stat(absPath)).size;
            await unlink(absPath);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new AppError('IO', 'Could not delete the cached archive', { cause: error });
        }
        const key = ref.toLowerCase();
        await this.mutateIndex((entries) => entries.filter((e) => e.ref.toLowerCase() !== key));
        return size;
    }
}
