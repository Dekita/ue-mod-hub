/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/state.ts
* 
* Validates and persists the games state, including migration of the previous app's game list.
* 
*/
import { join } from 'node:path';
import { z } from 'zod';
import type { Platform, Variant } from '@shared/types';
import { managedGameId } from '../base/ids';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { backupUnlessValid, readJsonFile, writeJsonFileAtomic } from '../base/json-file';
import { isRecord } from '../base/values';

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

/** Writes games.json. A file on disk that does not validate is copied to `games.json.corrupt-<time>` first. */
export async function saveGameRecords(stateDir: string, games: GameRecord[]): Promise<void> {
    await backupUnlessValid(gamesStateFile(stateDir), stateSchema);
    await writeJsonFileAtomic(gamesStateFile(stateDir), { version: 1, games });
}

export interface LoadedGames {
    games: GameRecord[];
    /** Set when the records were migrated from the previous app: its active game id. */
    migratedActiveId: string | null;
    /** True when the file was missing and the records came from migration (or are empty). */
    fresh: boolean;
    /** Set when games.json did not validate: a sentence for the user saying what was kept and what was not. */
    problem: string | null;
}

/**
 * Reads games.json. Without one, migrates the previous app's `games` store object:
 * `{ active: "<key>.<platform>.<variant>", <key>: { <platform>: { <variant>: "<path>" } } }`.
 * A file that does not validate is read record by record: valid games are kept, the others are
 * dropped and named in `problem`. It is not overwritten by migration, and the next save keeps a
 * copy of it (see saveGameRecords).
 */
export async function loadGameRecords(stateDir: string, knownKeys: ReadonlySet<string>, legacyStore: () => Record<string, unknown> | null): Promise<LoadedGames> {
    const result = await readJsonFile(gamesStateFile(stateDir), stateSchema);
    if (result.kind === 'ok') return { games: dedupe(result.value.games), migratedActiveId: null, fresh: false, problem: null };
    if (result.kind === 'invalid') {
        // A read error (locked, no access) says nothing about the content: do not carry on with an empty list.
        if ((result.error as NodeJS.ErrnoException | null)?.code) throw result.error;
        let raw: unknown = null;
        try {
            raw = JSON.parse((await readFile(gamesStateFile(stateDir), 'utf8')).replace(/^\uFEFF/, ''));
        } catch (error) {
            if ((error as NodeJS.ErrnoException | null)?.code) throw error;
            // not JSON at all: nothing in it can be kept
        }
        const { games, dropped } = salvageGameRecords(raw);
        const lost = dropped > 0 ? `${dropped} game(s) in it could not be read and were left out.` : games.length === 0 ? 'Nothing in it could be read.' : 'Its games were all read.';
        return {
            games,
            migratedActiveId: null,
            fresh: false,
            problem: `The list of your games (games.json) is damaged. ${lost} Add missing games again; a copy of the damaged file is kept beside it when the list is next changed.`,
        };
    }
    const migrated = migrateLegacyGames(legacyStore()?.['games'], knownKeys);
    return { ...migrated, fresh: true, problem: null };
}

/**
 * The game keys the user manages, read before the catalog is loaded: those in games.json or, without
 * one, those in the previous app's store that have a path. Null when games.json is there but cannot be
 * read (locked, no access), since that says nothing about which games are in it.
 */
export function managedGameKeys(stateDir: string, legacyStore: () => Record<string, unknown> | null): ReadonlySet<string> | null {
    let text: string;
    try {
        text = readFileSync(gamesStateFile(stateDir), 'utf8');
    } catch (error) {
        if ((error as NodeJS.ErrnoException | null)?.code !== 'ENOENT') return null;
        const legacy = legacyStore()?.['games'];
        const keys = isRecord(legacy) ? new Set(Object.keys(legacy)) : new Set<string>();
        return new Set(migrateLegacyGames(legacy, keys).games.map((game) => game.gameKey));
    }
    let raw: unknown = null;
    try {
        raw = JSON.parse(text.replace(/^﻿/, ''));
    } catch {
        // not JSON at all: no games in it
    }
    return new Set(salvageGameRecords(raw).games.map((game) => game.gameKey));
}

/** The valid game records of a games.json that did not validate as a whole, and how many were not. */
export function salvageGameRecords(raw: unknown): { games: GameRecord[]; dropped: number } {
    const entries = isRecord(raw) && Array.isArray(raw['games']) ? raw['games'] : [];
    const games: GameRecord[] = [];
    for (const entry of entries) {
        const parsed = recordSchema.safeParse(entry);
        if (parsed.success) games.push(parsed.data);
    }
    const kept = dedupe(games);
    return { games: kept, dropped: entries.length - kept.length };
}

function dedupe(games: GameRecord[]): GameRecord[] {
    const seen = new Set<string>();
    return games.filter((game) => !seen.has(game.id) && seen.add(game.id));
}

export function migrateLegacyGames(legacy: unknown, known: ReadonlySet<string>): { games: GameRecord[]; migratedActiveId: string | null } {
    if (!isRecord(legacy)) return { games: [], migratedActiveId: null };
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
