/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/lists/saved.ts
*
* The collections saved in the app, per game ("Co-op", "Vanilla+"): the mods installed when one was
* saved, each switched on or off, with a name, a description, an author, a version and the mod
* loaders in use. Kept in <stateDir>/mod-profiles.json, where the profiles they replace were kept:
* a file of profiles is read as collections (a profile becomes a collection of the mods it had
* switched on), and written back as collections at the next change.
*
*/
import { join } from 'node:path';
import { z } from 'zod';
import { COLLECTION_LIMITS } from '@shared/collections';
import { AppError } from '@shared/errors';
import type { CollectionInfo, CollectionLoader, SavedCollection } from '@shared/types';
import { readJsonFile, writeJsonFileAtomic } from '../../base/json-file';
import type { ModsContext } from '../context';
import { loadManifest } from '../installer';
import type { ModRecord } from '../store/manifest';
import { nexusKey } from '../store/keys';
import { cleanInfo } from './collection';
import type { Collection, ListEntry } from './collection';
import { buildPlanItems } from './modlist';

export const COLLECTIONS_FILE = 'mod-profiles.json';
export const MAX_COLLECTIONS = 50;
const MAX_MODS = 5000;

const id = z.number().int().positive().max(2_147_483_647);
/** A published collection as it is remembered: what names it on Nexus Mods, and the newest revision the app created. */
const publishedSchema = z.object({
    collectionId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
    slug: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
    gameSlug: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/),
    revision: z.number().int().positive(),
    publishedAt: z.string(),
});
export type StoredPublished = z.infer<typeof publishedSchema>;

/** The collection's page on Nexus Mods (drafts included, for the account that owns it). */
export const collectionPageUrl = (gameSlug: string, slug: string): string => `https://www.nexusmods.com/games/${gameSlug}/collections/${slug}`;

const storedSchema = z.object({
    name: z.string().min(1).max(COLLECTION_LIMITS.name),
    description: z.string().max(COLLECTION_LIMITS.description),
    author: z.string().max(COLLECTION_LIMITS.author),
    version: z.string().max(COLLECTION_LIMITS.version),
    loaders: z.array(z.object({ kind: z.enum(['ue4ss', 'dna']), version: z.string().max(40).nullable() })).max(2),
    savedAt: z.string(),
    mods: z
        .array(
            z.object({
                modId: id,
                fileId: id.nullable(),
                name: z.string().max(200).optional(),
                version: z.string().max(100).optional(),
                enabled: z.boolean(),
                fileName: z.string().max(260).optional(),
            }),
        )
        .max(MAX_MODS),
    local: z.array(z.object({ modKey: z.string().min(1).max(200), name: z.string().max(200).optional(), enabled: z.boolean() })).max(MAX_MODS),
    /** The Nexus Mods collection it was published as from the app (lists/publish.ts): the next publish adds a revision to it. */
    published: publishedSchema.optional(),
    /** The Nexus Mods collection and revision it was installed from (lists/nexus-collection.ts). */
    nexus: z.object({ gameSlug: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/), slug: z.string().regex(/^\w{1,40}$/), revision: id }).optional(),
});
export type StoredCollection = z.infer<typeof storedSchema>;

const collectionsFileSchema = z.object({ version: z.literal(2), games: z.record(z.string(), z.array(storedSchema)) });
type CollectionsFile = z.infer<typeof collectionsFileSchema>;

/** What the file held before collections: named sets of the keys of the mods switched on. */
const profileSchema = z.object({ name: z.string().min(1).max(60), modKeys: z.array(z.string().max(200)).max(MAX_MODS), savedAt: z.string() });
const profilesFileSchema = z.object({ version: z.literal(1), games: z.record(z.string(), z.array(profileSchema)) });

const empty = (): CollectionsFile => ({ version: 2, games: {} });
const byName = (a: { name: string }, b: { name: string }): number => a.name.localeCompare(b.name);
const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/**
 * A profile as a collection: the mods it had switched on, by what their keys say (a Nexus mod's key
 * names its page, and its file only for a file next to the main one). Every key is kept: one that
 * is not a Nexus key stays as it is, so it still finds its mod. Switching to it turns everything
 * else off, as switching to the profile did.
 */
export function profileToCollection(profile: z.infer<typeof profileSchema>): StoredCollection {
    const mods: StoredCollection['mods'] = [];
    const local: StoredCollection['local'] = [];
    const seen = new Set<string>();
    for (const key of profile.modKeys) {
        if (!key || seen.has(key)) continue;
        seen.add(key);
        const nexus = /^nexus:(\d{1,10})(?::(\d{1,10}))?$/.exec(key);
        const modId = nexus ? Number(nexus[1]) : 0;
        const fileId = nexus?.[2] ? Number(nexus[2]) : null;
        if (nexus && id.safeParse(modId).success && (fileId === null || id.safeParse(fileId).success)) mods.push({ modId, fileId, enabled: true });
        else local.push({ modKey: key, enabled: true });
    }
    return { name: profile.name, description: '', author: '', version: '', loaders: [], savedAt: profile.savedAt, mods, local };
}

export const toCollection = (gameKey: string | null, stored: StoredCollection): Collection => ({
    gameKey,
    info: { name: stored.name, description: stored.description, author: stored.author, version: stored.version },
    loaders: stored.loaders,
    mods: stored.mods,
    local: stored.local,
    ...(stored.nexus ? { nexus: stored.nexus } : {}),
});

/**
 * The collection's Nexus mods as a file should name them: the file installed now where the mod is
 * installed (a saved collection follows the versions the user has), else the file it was saved
 * with. A mod whose file was never recorded and that is not installed has nothing to name.
 */
export function shareableMods(stored: Pick<StoredCollection, 'mods'>, records: readonly ModRecord[]): ListEntry[] {
    const listed = new Set(stored.mods.map((m) => `${m.modId}:${m.fileId}`));
    const seen = new Set<string>();
    const result: ListEntry[] = [];
    for (const mod of stored.mods) {
        const exact = records.find((r) => r.nexus?.modId === mod.modId && r.nexus.fileId === mod.fileId);
        const main = exact ?? records.find((r) => r.key === nexusKey(mod.modId) && r.nexus && !listed.has(`${mod.modId}:${r.nexus.fileId}`));
        const entry: ListEntry | null = main?.nexus ? { modId: mod.modId, fileId: main.nexus.fileId, name: main.name, version: main.version, enabled: mod.enabled } : mod.fileId === null ? null : mod;
        if (!entry || seen.has(`${entry.modId}:${entry.fileId}`)) continue;
        seen.add(`${entry.modId}:${entry.fileId}`);
        result.push(entry);
    }
    return result;
}

function summarize(stored: StoredCollection, records: readonly ModRecord[]): SavedCollection {
    const items = buildPlanItems(stored.mods, records, () => null, undefined, { follow: true, local: stored.local });
    return {
        info: { name: stored.name, description: stored.description, author: stored.author, version: stored.version },
        loaders: stored.loaders,
        savedAt: stored.savedAt,
        modCount: stored.mods.length + stored.local.length,
        enabledCount: [...stored.mods, ...stored.local].filter((m) => m.enabled).length,
        localCount: stored.local.length,
        shareCount: shareableMods(stored, records).length,
        active: records.length > 0 && items.every((item) => item.switch === null && (item.action === 'keep' || item.action === 'unlisted')),
        published: stored.published ? { revision: stored.published.revision, url: collectionPageUrl(stored.published.gameSlug, stored.published.slug) } : null,
        ...(stored.nexus ? { nexus: stored.nexus } : {}),
    };
}

export function createSavedCollections(m: ModsContext, stateDir: string, now: () => Date = () => new Date()) {
    const file = join(stateDir, COLLECTIONS_FILE);
    const read = async (): Promise<CollectionsFile> => {
        const result = await readJsonFile(file, z.union([collectionsFileSchema, profilesFileSchema]));
        if (result.kind === 'ok') {
            if (result.value.version === 2) return result.value;
            return { version: 2, games: Object.fromEntries(Object.entries(result.value.games).map(([gameId, profiles]) => [gameId, profiles.map(profileToCollection)])) };
        }
        if (result.kind === 'invalid') m.log.warn(`${COLLECTIONS_FILE} is not valid; starting with no collections`);
        return empty();
    };
    const write = (data: CollectionsFile): Promise<void> => writeJsonFileAtomic(file, data);
    const find = (list: readonly StoredCollection[], name: string): StoredCollection | undefined => list.find((c) => sameName(c.name, name.replace(/\s+/g, ' ').trim()));
    /** A game whose folder cannot be read right now still lists its collections (none of them the current one). */
    const records = async (gameId: string): Promise<ModRecord[]> => {
        try {
            return (await loadManifest((await m.resolveGame(gameId)).ctx)).mods;
        } catch (error) {
            m.log.warn(`could not read the mods of ${gameId} for its collections`, error);
            return [];
        }
    };
    const summaries = async (gameId: string, list: readonly StoredCollection[]): Promise<SavedCollection[]> => {
        const installed = await records(gameId);
        return [...list].sort(byName).map((stored) => summarize(stored, installed));
    };

    return {
        async list(gameId: string): Promise<SavedCollection[]> {
            return summaries(gameId, (await read()).games[gameId] ?? []);
        },

        /** The stored collection of that name (any case). Throws NOT_FOUND. */
        async get(gameId: string, name: string): Promise<StoredCollection> {
            const stored = find((await read()).games[gameId] ?? [], name);
            if (!stored) throw new AppError('NOT_FOUND', 'That collection was not found.');
            return stored;
        },

        /**
         * Saves the game's mods as they are now under `info.name`, replacing a collection of the same
         * name: the mods that are switched on, in the installed order, and the loaders that are
         * installed. A mod that is switched off is not part of the collection (switching to the
         * collection later turns off whatever it does not list).
         */
        async save(gameId: string, rawInfo: { name: string; description?: string; author?: string; version?: string }): Promise<SavedCollection[]> {
            const info: CollectionInfo = cleanInfo(rawInfo);
            const { game, ctx } = await m.resolveGame(gameId);
            const installed = (await loadManifest(ctx)).mods;
            const statuses = await m.core.modloader.status(game).catch(() => []);
            const loaders: CollectionLoader[] = statuses.filter((s) => s.state === 'installed').map((s) => ({ kind: s.kind, version: s.installedVersion }));
            const stored: StoredCollection = {
                ...info,
                loaders,
                savedAt: now().toISOString(),
                mods: installed.flatMap((r) => (r.nexus && r.enabled ? [{ modId: r.nexus.modId, fileId: r.nexus.fileId, name: r.name, version: r.version, enabled: r.enabled }] : [])),
                local: installed.filter((r) => !r.nexus && r.enabled).map((r) => ({ modKey: r.key, name: r.name, enabled: r.enabled })),
            };
            const data = await read();
            // Saved over one that is on Nexus Mods: it stays that collection, and its next publish is a new revision.
            const published = find(data.games[gameId] ?? [], info.name)?.published;
            if (published) stored.published = published;
            const others = (data.games[gameId] ?? []).filter((c) => !sameName(c.name, info.name));
            if (others.length >= MAX_COLLECTIONS) throw new AppError('INVALID_ARGS', `A game can have at most ${MAX_COLLECTIONS} collections.`);
            data.games[gameId] = [...others, stored];
            await write(data);
            return summaries(gameId, data.games[gameId]);
        },

        /**
         * Brings a collection up to date with the game's mods as they are now. Its name, description,
         * author and version stay, and so does its place on Nexus Mods. Throws NOT_FOUND.
         */
        async update(gameId: string, name: string): Promise<SavedCollection[]> {
            const stored = find((await read()).games[gameId] ?? [], name);
            if (!stored) throw new AppError('NOT_FOUND', 'That collection was not found.');
            return this.save(gameId, { name: stored.name, description: stored.description, author: stored.author, version: stored.version });
        },

        /**
         * Keeps a collection that came from outside the app (a file, pasted text) among the game's
         * collections, and returns the name it has there. Never replaces one the user has: a
         * taken name gets " (2)", unless that collection lists the very same mods. Null when the
         * game has no room for another. A collection from Nexus Mods takes the place of the one
         * kept from an earlier revision of it (under the name that one has).
         */
        async keep(gameId: string, collection: Collection, fallbackName: string): Promise<string | null> {
            const info = collection.info ?? cleanInfo({ name: fallbackName });
            const mods = collection.mods.map((mod) => ({ ...mod, enabled: mod.enabled !== false }));
            const data = await read();
            const list = data.games[gameId] ?? [];
            const origin = collection.nexus;
            const earlier = origin ? list.find((c) => c.nexus?.slug === origin.slug && c.nexus.gameSlug === origin.gameSlug) : undefined;
            if (origin && earlier) {
                data.games[gameId] = list.map((c) => (c === earlier ? { ...c, ...info, name: c.name, loaders: collection.loaders, savedAt: now().toISOString(), mods, local: collection.local, nexus: origin } : c));
                await write(data);
                return earlier.name;
            }
            const same = (stored: StoredCollection): boolean => JSON.stringify([stored.mods, stored.local, stored.loaders]) === JSON.stringify([mods, collection.local, collection.loaders]);
            let name = info.name;
            for (let n = 2; ; n++) {
                const taken = find(list, name);
                if (!taken) break;
                if (same(taken)) return taken.name;
                const suffix = ` (${n})`;
                name = `${info.name.slice(0, COLLECTION_LIMITS.name - suffix.length)}${suffix}`;
            }
            if (list.length >= MAX_COLLECTIONS) return null;
            data.games[gameId] = [...list, { ...info, name, loaders: collection.loaders, savedAt: now().toISOString(), mods, local: collection.local, ...(origin ? { nexus: origin } : {}) }];
            await write(data);
            return name;
        },

        /** Remembers where the collection is on Nexus Mods, or (null) forgets it. Throws NOT_FOUND. */
        async setPublished(gameId: string, name: string, published: StoredPublished | null): Promise<void> {
            const data = await read();
            const target = find(data.games[gameId] ?? [], name);
            if (!target) throw new AppError('NOT_FOUND', 'That collection was not found.');
            if (published) target.published = published;
            else delete target.published;
            await write(data);
        },

        async remove(gameId: string, name: string): Promise<SavedCollection[]> {
            const data = await read();
            const list = data.games[gameId] ?? [];
            const target = find(list, name);
            if (!target) throw new AppError('NOT_FOUND', 'That collection was not found.');
            data.games[gameId] = list.filter((c) => c !== target);
            await write(data);
            return summaries(gameId, data.games[gameId]);
        },
    };
}

export type SavedCollections = ReturnType<typeof createSavedCollections>;
