import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Core, ResolvedGame } from '../core';
import { isDirectory } from '../games/validate';
import { Placement } from './place';
import { emptyRecord, readRecord, writeRecord } from './record';

/**
 * Bundled helper mods (resources/app-mods/<folder>) the previous app copied into the game before
 * joining a listed server. Only Palworld has any.
 */
export function appModsFolder(game: Pick<ResolvedGame, 'gameKey' | 'variant'>): string | null {
    if (game.gameKey !== 'palworld') return null;
    return game.variant === 'server' ? 'palserver' : 'palworld';
}

/** Copies the bundled app mods into the game root and records them so modloader uninstall removes them. */
export async function installAppMods(core: Core, game: ResolvedGame): Promise<number> {
    const folder = appModsFolder(game);
    if (!folder) return 0;
    const source = join(core.paths.resourcesDir, 'app-mods', folder);
    if (!(await isDirectory(source))) {
        core.logger.warn(`bundled app mods not found: ${source}`);
        return 0;
    }
    const staging = join(core.paths.tempDir, `app-mods-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    const placement = new Placement(game.paths.root, join(staging, 'backup'));
    try {
        await placement.placeTree(source, game.paths.root);
        const record = (await readRecord(game.paths.root)) ?? emptyRecord();
        const placed = placement.result();
        const union = (a: string[] = [], b: string[]) => [...new Set([...a, ...b])].sort();
        record.appMods = { files: union(record.appMods?.files, placed.files), dirs: union(record.appMods?.dirs, placed.dirs) };
        await writeRecord(game.paths.root, record);
        return placed.files.length;
    } catch (error) {
        await placement.rollback();
        throw error;
    } finally {
        await rm(staging, { recursive: true, force: true }).catch(() => undefined);
    }
}
