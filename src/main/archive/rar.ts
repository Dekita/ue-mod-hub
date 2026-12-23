/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/archive/rar.ts
* 
* RAR backend that lists and extracts RAR archives and maps failures to app errors.
* 
*/
import { createExtractorFromFile } from 'node-unrar-js';
import type { FileHeader } from 'node-unrar-js';
import { AppError } from '@shared/errors';
import { checkEntryPath } from './entry-path';
import type { RawEntry } from './entry-path';

function rarError(error: unknown): AppError {
    if (error instanceof AppError) return error;
    const reason = (error as { reason?: unknown } | null)?.reason;
    if (reason === 'ERAR_MISSING_PASSWORD' || reason === 'ERAR_BAD_PASSWORD') {
        return new AppError('ARCHIVE_INVALID', 'The archive is password protected', { cause: error });
    }
    return new AppError('ARCHIVE_INVALID', 'The RAR archive could not be read or is damaged', { cause: error });
}

function toRawEntry(header: FileHeader): RawEntry {
    if (header.flags.encrypted) throw new AppError('ARCHIVE_INVALID', 'The archive is password protected');
    return { path: header.name, isDirectory: header.flags.directory, sizeBytes: header.unpSize };
}

export async function listRar(archivePath: string, signal?: AbortSignal): Promise<RawEntry[]> {
    try {
        const extractor = await createExtractorFromFile({ filepath: archivePath });
        const entries: RawEntry[] = [];
        for (const header of extractor.getFileList().fileHeaders) {
            if (signal?.aborted) throw new AppError('CANCELLED', 'Cancelled');
            entries.push(toRawEntry(header));
        }
        return entries;
    } catch (error) {
        throw rarError(error);
    }
}

/**
 * Streams every entry to disk under `destDir` (node-unrar-js writes through file descriptors,
 * nothing is buffered in memory). Names were validated by `list` first; the transform re-checks
 * them so a name can never be joined onto destDir unvalidated.
 */
export async function extractRar(
    archivePath: string,
    destDir: string,
    totalFiles: number,
    options: { signal?: AbortSignal; onProgress?: (fraction: number) => void; extensions?: readonly string[] },
): Promise<void> {
    const wanted = options.extensions ? new Set(options.extensions) : null;
    const keep = (name: string): boolean => !wanted || wanted.has(name.slice(name.lastIndexOf('.') + 1).toLowerCase());
    try {
        const extractor = await createExtractorFromFile({
            filepath: archivePath,
            targetPath: destDir,
            filenameTransform: (name: string) => {
                const checked = checkEntryPath(name);
                if (!checked.ok) throw new AppError('ARCHIVE_UNSAFE', `The archive contains an unsafe entry: ${name}`);
                return checked.path;
            },
        });
        let done = 0;
        for (const file of extractor.extract({ files: (header) => header.flags.directory || keep(header.name) }).files) {
            if (options.signal?.aborted) throw new AppError('CANCELLED', 'Cancelled');
            if (!file.fileHeader.flags.directory) done++;
            if (totalFiles > 0) options.onProgress?.(Math.min(1, done / totalFiles));
        }
    } catch (error) {
        throw rarError(error);
    }
}
