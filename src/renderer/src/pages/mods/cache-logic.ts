/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/mods/cache-logic.ts
* 
* Pure logic that summarizes cached archives, splitting used from unused and totaling sizes.
* 
*/
import type { CachedArchive } from '@shared/types';

export interface CacheSummary {
    /** Unused first, then largest first. */
    archives: CachedArchive[];
    unused: CachedArchive[];
    totalBytes: number;
    unusedBytes: number;
}

export interface CacheGroup extends CacheSummary {
    /** null: archives the app could not tie to a game. */
    gameKey: string | null;
}

/**
 * Archives by game: the current game first, then the others by name, then any without a game.
 * In each group mods come before mod loader files.
 */
export function cacheGroups(archives: readonly CachedArchive[], currentKey: string, nameOf: (gameKey: string) => string): CacheGroup[] {
    const byGame = new Map<string | null, CachedArchive[]>();
    for (const archive of archives) byGame.set(archive.gameKey, [...(byGame.get(archive.gameKey) ?? []), archive]);
    const rank = (key: string | null): number => (key === currentKey ? 0 : key === null ? 2 : 1);
    return [...byGame.entries()]
        .sort(([a], [b]) => rank(a) - rank(b) || (a && b ? nameOf(a).localeCompare(nameOf(b)) : 0))
        .map(([gameKey, list]) => {
            const summary = cacheSummary(list);
            const kindRank = (a: CachedArchive): number => (a.kind === 'loader' ? 1 : 0);
            return { gameKey, ...summary, archives: [...summary.archives].sort((a, b) => kindRank(a) - kindRank(b)) };
        });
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
