import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import { extname } from 'node:path';
import { AppError } from '@shared/errors';
import type { ArchiveEntry } from '@shared/types';
import type { ArchiveService, Core } from '../core';
import { normalizeEntries } from './entry-path';
import type { RawEntry } from './entry-path';
import { extractRar, listRar } from './rar';
import { extract7z, list7z } from './sevenzip';
import { verifyExtractedTree } from './verify-tree';

export const SUPPORTED_ARCHIVE_EXTENSIONS = ['.zip', '.7z', '.rar'] as const;

type Kind = 'zip' | '7z' | 'rar';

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

export function createArchiveService(core: Pick<Core, 'logger'>): ArchiveService {
    const log = core.logger.child('archive');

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
            const owned = await isEmptyOrMissing(destDir);
            await mkdir(destDir, { recursive: true });
            try {
                if (kind === 'rar') {
                    const files = entries.filter((e) => !e.isDirectory).length;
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
