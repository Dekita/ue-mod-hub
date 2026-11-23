import type { CachedArchive } from '@shared/types';

export interface CacheSummary {
    /** Unused first, then largest first. */
    archives: CachedArchive[];
    unused: CachedArchive[];
    totalBytes: number;
    unusedBytes: number;
}

export function cacheSummary(archives: readonly CachedArchive[]): CacheSummary {
    const sorted = [...archives].sort(
        (a, b) => Number(a.inUseBy.length > 0) - Number(b.inUseBy.length > 0) || b.sizeBytes - a.sizeBytes || a.fileName.localeCompare(b.fileName),
    );
    const unused = sorted.filter((a) => a.inUseBy.length === 0);
    return {
        archives: sorted,
        unused,
        totalBytes: archives.reduce((sum, a) => sum + a.sizeBytes, 0),
        unusedBytes: unused.reduce((sum, a) => sum + a.sizeBytes, 0),
    };
}
