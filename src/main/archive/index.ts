/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/archive/index.ts
* 
* Archive service that picks the zip, 7z or rar backend by extension to list and extract archives.
* 
*/
import { extOf } from '../base/file-names';
import { mkdir, readdir, rm, stat, statfs } from 'node:fs/promises';
import { dirname, extname, parse } from 'node:path';
import { AppError } from '@shared/errors';
import type { ArchiveEntry } from '@shared/types';
import type { ArchiveService, Core } from '../core';
import { normalizeEntries } from './entry-path';
import type { RawEntry } from './entry-path';
import { extractRar, listRar } from './rar';
import { extract7z, list7z } from './sevenzip';
import { verifyExtractedTree } from './verify-tree';

type Kind = 'zip' | '7z' | 'rar';

/** File names of the archive types the app opens. */
export const ARCHIVE_FILE = /\.(zip|7z|rar)$/i;

function kindOf(filePath: string): Kind | null {
    const ext = extname(filePath).toLowerCase();
    if (ext === '.zip') return 'zip';
    if (ext === '.7z') return '7z';
    if (ext === '.rar') return 'rar';
    return null;
}

async function requireArchiveFile(archivePath: string): Promise<Kind> {
    const kind = kindOf(archivePath);
    if (!kind) throw new AppError('ARCHIVE_INVALID', 'Unsupported archive type (use .zip, .7z or .rar)');
    try {
        if (!(await stat(archivePath)).isFile()) throw new Error('not a file');
    } catch (error) {
        throw new AppError('ARCHIVE_MISSING', 'The archive file could not be found', { cause: error });
    }
    return kind;
}

async function listRaw(archivePath: string, kind: Kind, signal?: AbortSignal): Promise<RawEntry[]> {
    return kind === 'rar' ? listRar(archivePath, signal) : list7z(archivePath, kind, signal);
}

async function isEmptyOrMissing(dir: string): Promise<boolean> {
    try {
        return (await readdir(dir)).length === 0;
    } catch {
        return true;
    }
}

/** The most an archive may unpack to: far more than any mod, far less than a decompression bomb. */
export const MAX_EXTRACTED_BYTES = 200 * 1024 ** 3;
/** Left free on the drive after unpacking. */
const FREE_SPACE_MARGIN = 64 * 1024 ** 2;

export interface ArchiveLimits {
    maxExtractedBytes?: number;
    /** Free bytes on the drive holding `dir`, or null when unknown. */
    freeBytes?: (dir: string) => Promise<number | null>;
}

/** Free space of the drive that holds `dir` (which may not exist yet), or null when it cannot be told. */
async function freeBytesAt(dir: string): Promise<number | null> {
    for (let current = dir; ; current = dirname(current)) {
        try {
            const info = await statfs(current);
            return Number(info.bavail) * Number(info.bsize);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || dirname(current) === current) return null;
        }
    }
}

function sizeText(bytes: number): string {
    const units = ['bytes', 'KB', 'MB', 'GB', 'TB'];
    let value = bytes;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit++;
    }
    return `${unit === 0 ? value : value.toFixed(1)} ${units[unit] ?? ''}`;
}

export function createArchiveService(core: Pick<Core, 'logger'>, limits: ArchiveLimits = {}): ArchiveService {
    const log = core.logger.child('archive');
    const maxExtractedBytes = limits.maxExtractedBytes ?? MAX_EXTRACTED_BYTES;
    const freeBytes = limits.freeBytes ?? freeBytesAt;

    /** Before anything is written: the listed sizes must stay under the cap and fit on the drive. */
    const checkRoom = async (entries: readonly ArchiveEntry[], destDir: string, extensions?: readonly string[]): Promise<void> => {
        const wanted = extensions ? new Set(extensions) : null;
        let total = 0;
        for (const entry of entries) if (!entry.isDirectory && (!wanted || wanted.has(extOf(entry.path)))) total += entry.sizeBytes;
        if (total > maxExtractedBytes) {
            throw new AppError('ARCHIVE_UNSAFE', `The archive unpacks to ${sizeText(total)}, more than the ${sizeText(maxExtractedBytes)} the app allows.`);
        }
        const free = await freeBytes(destDir).catch(() => null);
        if (free !== null && total + FREE_SPACE_MARGIN > free) {
            throw new AppError('IO', `Not enough free space to unpack this archive: it needs ${sizeText(total)} and ${sizeText(free)} is free on ${parse(destDir).root || 'the drive the app unpacks to'}.`);
        }
    };

    const list = async (archivePath: string, options?: { signal?: AbortSignal }): Promise<ArchiveEntry[]> => {
        const kind = await requireArchiveFile(archivePath);
        return normalizeEntries(await listRaw(archivePath, kind, options?.signal));
    };

    return {
        isSupported(filePath: string): boolean {
            return kindOf(filePath) !== null;
        },

        list,

        async extract(archivePath, destDir, options = {}): Promise<void> {
            const kind = await requireArchiveFile(archivePath);
            // Validate every name before anything is written.
            const entries = normalizeEntries(await listRaw(archivePath, kind, options.signal));
            await checkRoom(entries, destDir, options.extensions);
            const owned = await isEmptyOrMissing(destDir);
            await mkdir(destDir, { recursive: true });
            try {
                if (kind === 'rar') {
                    const wanted = options.extensions ? new Set(options.extensions) : null;
                    const files = entries.filter((e) => !e.isDirectory && (!wanted || wanted.has(extOf(e.path)))).length;
                    await extractRar(archivePath, destDir, files, options);
                } else {
                    await extract7z(archivePath, kind, destDir, options);
                }
                await verifyExtractedTree(destDir);
                options.onProgress?.(1);
            } catch (error) {
                if (owned) await rm(destDir, { recursive: true, force: true }).catch(() => undefined);
                const appError = AppError.from(error);
                if (appError.code === 'ARCHIVE_UNSAFE') log.warn(`refused unsafe archive: ${appError.message}`);
                throw appError;
            }
        },
    };
}
