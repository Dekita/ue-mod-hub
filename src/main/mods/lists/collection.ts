/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/lists/collection.ts
*
* What a collection is in main, and the files one is read from and written to: the collection file
* (`ue-mod-hub.collection`), and the two older mod list formats, which are read as a collection
* without the extra information (every mod switched on, no loader).
*
* A collection file comes from someone else: it is checked strictly, bounded in size, and its text
* is cleaned of control and text-reordering characters before anything shows it.
*
*/
import { z } from 'zod';
import { COLLECTION_LIMITS } from '@shared/collections';
import { AppError } from '@shared/errors';
import type { CollectionFile, CollectionInfo, CollectionLoader, CollectionNexusOrigin } from '@shared/types';
import { plainLine } from '../../games/catalog/user-configs';

/** A Nexus mod of a collection. */
export interface ListEntry {
    modId: number;
    /** Null only for a mod carried over from an old profile, which did not record the file. */
    fileId: number | null;
    name?: string;
    version?: string;
    /** Switched on by the collection (the default) or off. */
    enabled?: boolean;
    /** Archive name from the old list format, used to find archives cached by the old app. */
    fileName?: string;
}

/** A mod without a Nexus page, known by its key in the game it was saved for. Never in a file. */
export interface LocalEntry {
    modKey: string;
    name?: string;
    enabled: boolean;
}

/**
 * A named set of mods in order, each switched on or off, with the loaders it expects. The one
 * shape behind a collection saved in the app, a collection file and the older mod lists.
 */
export interface Collection {
    /** Null when the source did not record the game (the oldest list format). */
    gameKey: string | null;
    /** Null for a bare list of mods. */
    info: CollectionInfo | null;
    loaders: CollectionLoader[];
    mods: ListEntry[];
    local: LocalEntry[];
    /** The Nexus Mods collection and revision it was read from, when it was. Never in a file. */
    nexus?: CollectionNexusOrigin;
}

export const MAX_ENTRIES = 1000;
const MAX_FILE_ID = 2_147_483_647;
const strictId = z.number().int().positive().max(MAX_FILE_ID);
const looseId = z.coerce.number().int().positive().max(MAX_FILE_ID);

const collectionFileSchema = z.strictObject({
    format: z.literal('ue-mod-hub.collection'),
    version: z.literal(1),
    gameKey: z.string().min(1).max(80),
    info: z.strictObject({
        name: z.string().min(1).max(COLLECTION_LIMITS.name),
        description: z.string().max(COLLECTION_LIMITS.description).optional(),
        author: z.string().max(COLLECTION_LIMITS.author).optional(),
        version: z.string().max(COLLECTION_LIMITS.version).optional(),
    }),
    loaders: z
        .array(z.strictObject({ kind: z.enum(['ue4ss', 'dna']), version: z.string().max(40).nullable() }))
        .max(2)
        .optional(),
    mods: z
        .array(
            z.strictObject({
                modId: strictId,
                fileId: strictId,
                name: z.string().max(200).optional(),
                version: z.string().max(100).optional(),
                enabled: z.boolean(),
            }),
        )
        .max(MAX_ENTRIES),
});

const modListFileSchema = z.object({
    format: z.literal('ue-mod-hub.modlist'),
    version: z.literal(1),
    gameKey: z.string().min(1).max(80),
    mods: z
        .array(
            z.object({
                modId: looseId,
                fileId: looseId,
                name: z.string().max(200).optional(),
                version: z.string().max(100).optional(),
            }),
        )
        .max(MAX_ENTRIES),
});

/** The old app's export: an array of { name, mod_id, author, version, file_id, file_name }. */
const legacyListSchema = z
    .array(
        z.looseObject({
            mod_id: looseId,
            file_id: looseId,
            name: z.string().max(200).optional(),
            version: z.union([z.string(), z.number()]).optional(),
            file_name: z.string().max(260).optional(),
        }),
    )
    .min(1)
    .max(MAX_ENTRIES);

/** Several lines of someone else's text: each made safe like a single line, line breaks kept, no run of empty lines. */
function plainLines(text: string): string {
    return text
        .split(/\r\n|\r|\n/)
        .map(plainLine)
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

/**
 * A collection's own words, cleaned and cut to their limits. Throws INVALID_ARGS when nothing is
 * left of the name.
 */
export function cleanInfo(info: { name: string; description?: string; author?: string; version?: string }): CollectionInfo {
    const name = plainLine(info.name).replace(/\s+/g, ' ').slice(0, COLLECTION_LIMITS.name).trim();
    if (!name) throw new AppError('INVALID_ARGS', 'The collection needs a name.');
    return {
        name,
        description: plainLines(info.description ?? '').slice(0, COLLECTION_LIMITS.description),
        author: plainLine(info.author ?? '').slice(0, COLLECTION_LIMITS.author),
        version: plainLine(info.version ?? '').slice(0, COLLECTION_LIMITS.version),
    };
}

/** An entry with its texts cleaned; an empty name or version is left out. */
function cleanEntry(entry: ListEntry): ListEntry {
    const name = plainLine(entry.name ?? '');
    const version = plainLine(entry.version ?? '');
    const fileName = plainLine(entry.fileName ?? '');
    return {
        modId: entry.modId,
        fileId: entry.fileId,
        ...(name ? { name } : {}),
        ...(version ? { version } : {}),
        ...(entry.enabled === undefined ? {} : { enabled: entry.enabled }),
        ...(fileName ? { fileName } : {}),
    };
}

/** The first entry of each key wins. */
function dedupe(entries: ListEntry[], key: (entry: ListEntry) => string): ListEntry[] {
    const seen = new Set<string>();
    return entries.filter((e) => (seen.has(key(e)) ? false : (seen.add(key(e)), true)));
}

const byMod = (entry: ListEntry): string => String(entry.modId);
const byFile = (entry: ListEntry): string => `${entry.modId}:${entry.fileId}`;

/** One loader per kind, the first named. */
function cleanLoaders(loaders: readonly CollectionLoader[]): CollectionLoader[] {
    const seen = new Set<string>();
    const result: CollectionLoader[] = [];
    for (const loader of loaders) {
        if (seen.has(loader.kind)) continue;
        seen.add(loader.kind);
        const version = loader.version === null ? '' : plainLine(loader.version);
        result.push({ kind: loader.kind, version: version || null });
    }
    return result;
}

/**
 * Reads a collection from text: a collection file, or one of the older mod lists (then every mod is
 * switched on and nothing is known about loaders). Throws INVALID_ARGS for anything else.
 */
export function parseCollection(text: string): Collection {
    let value: unknown;
    try {
        value = JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch {
        throw new AppError('INVALID_ARGS', 'The collection is not valid JSON');
    }
    const collection = collectionFileSchema.safeParse(value);
    if (collection.success) {
        const data = collection.data;
        return {
            gameKey: data.gameKey,
            info: cleanInfo(data.info),
            loaders: cleanLoaders(data.loaders ?? []),
            // A collection may hold several files of one mod page; the same file twice is one entry.
            mods: dedupe(data.mods.map(cleanEntry), byFile),
            local: [],
        };
    }
    const list = modListFileSchema.safeParse(value);
    if (list.success) {
        return { gameKey: list.data.gameKey, info: null, loaders: [], mods: dedupe(list.data.mods.map(cleanEntry), byMod), local: [] };
    }
    const legacy = legacyListSchema.safeParse(value);
    if (legacy.success) {
        const mods = legacy.data.map((m) =>
            cleanEntry({
                modId: m.mod_id,
                fileId: m.file_id,
                name: m.name,
                version: m.version === undefined ? undefined : String(m.version),
                fileName: m.file_name,
            }),
        );
        return { gameKey: null, info: null, loaders: [], mods: dedupe(mods, byMod), local: [] };
    }
    throw new AppError('INVALID_ARGS', 'This is not a collection made by UE Mod Hub');
}

/** The collection as a file to share: its Nexus mods whose file is known, in order. Mods without a Nexus page stay out. */
export function buildCollectionFile(gameKey: string, collection: Pick<Collection, 'info' | 'loaders' | 'mods'>, fallbackName = 'Collection'): CollectionFile {
    const info = collection.info ?? { name: fallbackName, description: '', author: '', version: '' };
    return {
        format: 'ue-mod-hub.collection',
        version: 1,
        gameKey,
        info,
        loaders: collection.loaders.map((loader) => ({ kind: loader.kind, version: loader.version })),
        mods: collection.mods.flatMap((mod) =>
            mod.fileId === null
                ? []
                : [{ modId: mod.modId, fileId: mod.fileId, ...(mod.name ? { name: mod.name } : {}), ...(mod.version ? { version: mod.version } : {}), enabled: mod.enabled !== false }],
        ),
    };
}

/** Names Windows keeps for devices: never a file name, whatever the extension. */
const RESERVED_NAME = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** The name offered when a collection is saved to a file: its own name where that makes a file name, else `fallback`. */
export function collectionFileName(name: string, fallback: string): string {
    const stem = plainLine(name)
        .replace(/[<>:"/\\|?*]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 80)
        .replace(/[. ]+$/, '');
    return `${stem && !RESERVED_NAME.test(stem) ? stem : fallback}.json`;
}
