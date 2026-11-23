/** Holds the loaded catalog and reloads it on demand. Electron-free. */
import type { GameDefinition } from '@shared/types';
import type { Logger } from '../../core';
import { loadGameCatalog } from './loader';
import type { ArtFile, CatalogRoots, LoadedCatalog } from './loader';

export interface CatalogStore {
    /** The last loaded catalog (loads on first use). */
    current(): LoadedCatalog;
    /** Rescans the folders. */
    reload(): LoadedCatalog;
    /** An image the art route may serve, or null. Never builds a path from the request. */
    artFile(gameKey: string, fileName: string): ArtFile | null;
}

export function createCatalogStore(roots: CatalogRoots, logger: Logger): CatalogStore {
    let loaded: LoadedCatalog | null = null;
    const load = (): LoadedCatalog => {
        const next = loadGameCatalog(roots);
        for (const problem of next.problems) logger.warn(`game config problem: ${problem.message}`, { file: problem.file });
        logger.info(`loaded ${next.games.length} game definition(s) (${next.games.filter((g) => g.source === 'user').length} from the user folder)`);
        loaded = next;
        return next;
    };
    return {
        current: () => loaded ?? load(),
        reload: load,
        artFile(gameKey, fileName) {
            return (loaded ?? load()).files.get(gameKey)?.get(fileName) ?? null;
        },
    };
}

/** A fixed catalog (tests, or callers that already have definitions). */
export function staticCatalogStore(games: readonly GameDefinition[]): CatalogStore {
    const loaded: LoadedCatalog = { games: [...games], files: new Map(), problems: [] };
    return { current: () => loaded, reload: () => loaded, artFile: () => null };
}
