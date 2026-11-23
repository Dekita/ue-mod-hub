import { join } from 'node:path';
import { z } from 'zod';
import { GAME_CATALOG } from '@shared/catalog';
import type { Platform, Variant } from '@shared/types';
import { managedGameId } from '../base/ids';
import { readJsonFile, writeJsonFileAtomic } from './json-file';

const platformSchema = z.enum(['steam', 'epic', 'xbox']) satisfies z.ZodType<Platform>;
const variantSchema = z.enum(['game', 'demo', 'server']) satisfies z.ZodType<Variant>;

const customSchema = z.object({
    name: z.string().min(1).max(80),
    nexusSlug: z.string().max(80).nullable(),
    projectRoot: z.string().min(1).max(260),
    exe: z.string().min(1).max(260),
});

const recordSchema = z.object({
    id: z.string().min(1),
    gameKey: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
    platform: platformSchema,
    variant: variantSchema,
    path: z.string().min(1),
    custom: customSchema.optional(),
});

const stateSchema = z.object({ version: z.literal(1), games: z.array(recordSchema) });

export type GameRecord = z.infer<typeof recordSchema>;
export type CustomGameData = z.infer<typeof customSchema>;

export function gamesStateFile(stateDir: string): string {
    return join(stateDir, 'games.json');
}

export async function saveGameRecords(stateDir: string, games: GameRecord[]): Promise<void> {
    await writeJsonFileAtomic(gamesStateFile(stateDir), { version: 1, games });
}

export interface LoadedGames {
    games: GameRecord[];
    /** Set when the records were migrated from the previous app: its active game id. */
    migratedActiveId: string | null;
    /** True when the file was missing or unreadable and the records came from migration (or are empty). */
    fresh: boolean;
}

/**
 * Reads games.json. Without one, migrates the previous app's `games` store object:
 * `{ active: "<key>.<platform>.<variant>", <key>: { <platform>: { <variant>: "<path>" } } }`.
 * A corrupt file is not overwritten by migration; it yields an empty list until the next save.
 */
export async function loadGameRecords(stateDir: string, legacyStore: () => Record<string, unknown> | null): Promise<LoadedGames> {
    const result = await readJsonFile(gamesStateFile(stateDir), stateSchema);
    if (result.kind === 'ok') return { games: dedupe(result.value.games), migratedActiveId: null, fresh: false };
    if (result.kind === 'invalid') return { games: [], migratedActiveId: null, fresh: false };
    const migrated = migrateLegacyGames(legacyStore()?.['games']);
    return { ...migrated, fresh: true };
}

function dedupe(games: GameRecord[]): GameRecord[] {
    const seen = new Set<string>();
    return games.filter((game) => !seen.has(game.id) && seen.add(game.id));
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

export function migrateLegacyGames(legacy: unknown): { games: GameRecord[]; migratedActiveId: string | null } {
    if (!isRecord(legacy)) return { games: [], migratedActiveId: null };
    const known = new Set(GAME_CATALOG.map((game) => game.key));
    const games: GameRecord[] = [];
    for (const [gameKey, platforms] of Object.entries(legacy)) {
        if (gameKey === 'active' || !known.has(gameKey) || !isRecord(platforms)) continue;
        for (const [platform, variants] of Object.entries(platforms)) {
            const parsedPlatform = platformSchema.safeParse(platform);
            if (!parsedPlatform.success || !isRecord(variants)) continue;
            for (const [variant, path] of Object.entries(variants)) {
                const parsedVariant = variantSchema.safeParse(variant);
                if (!parsedVariant.success || typeof path !== 'string' || path.trim() === '') continue;
                const id = managedGameId(gameKey, parsedPlatform.data, parsedVariant.data);
                games.push({ id, gameKey, platform: parsedPlatform.data, variant: parsedVariant.data, path });
            }
        }
    }
    const active = typeof legacy['active'] === 'string' ? legacy['active'] : null;
    return { games, migratedActiveId: games.some((game) => game.id === active) ? active : null };
}
