/**
 * Schema of a hand-written `games/<key>/game.json`. Electron-free.
 *
 * This file is the single source of truth for the config format: resources/games/game.schema.json is
 * generated from it (`yarn gen:schema`, see scripts/generate-game-schema.mjs), so every field carries its
 * description here. Keep it free of runtime imports other than zod (type imports are fine): the
 * generator script loads it with plain node.
 */
import { z } from 'zod';
import type { GameVariantDefinition, ModloaderKind, ModloaderSource, ModloaderSpec, Platform, PlatformTarget, Variant } from '@shared/types';

export const GAME_KEY_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const IMAGE_EXTENSIONS = ['webp', 'png', 'jpg', 'jpeg'] as const;
export const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
export const MAX_BACKGROUNDS = 9;
export const MAX_CONFIG_BYTES = 256 * 1024;
export const MODLOADER_KINDS: readonly ModloaderKind[] = ['ue4ss', 'dna'];
/** Same rule as nxm:// link game slugs (src/main/nexus/nxm.ts). */
const NEXUS_GAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const MAX_ASSET_PATTERN = 200;

/** A plain file name inside the game's folder: no separators, no `..`, no leading dot. */
const PLAIN_FILE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_\-. ]{0,99}$/;

export function isPlainFileName(name: string): boolean {
    return PLAIN_FILE_NAME.test(name) && !name.includes('..') && !name.endsWith('.') && !name.endsWith(' ');
}

export function isImageFileName(name: string): boolean {
    const ext = name.toLowerCase().split('.').pop() ?? '';
    return isPlainFileName(name) && (IMAGE_EXTENSIONS as readonly string[]).includes(ext);
}

const isValidRegex = (source: string): boolean => {
    try {
        new RegExp(source, 'i');
        return true;
    } catch {
        return false;
    }
};

const imageFile = z
    .string()
    .regex(/^[A-Za-z0-9_][A-Za-z0-9_\-. ]{0,99}\.([wW][eE][bB][pP]|[pP][nN][gG]|[jJ][pP][eE]?[gG])$/, {
        message: 'must be a plain webp/png/jpg/jpeg file name in this game\'s folder (no folders, no "..")',
    })
    .refine((name) => !name.includes('..') && !/[. ]$/.test(name), { message: 'must not contain ".." or end with "." or a space' })
    .describe('A webp/png/jpg/jpeg file in this folder (no sub-folders), at most 12 MB.');

const platformTargetSchema = z
    .strictObject({
        appId: z
            .string()
            .regex(/^\d{1,12}$/, 'must be the numeric store app id, e.g. "1623730"')
            .nullable()
            .optional()
            .describe('Store app id (the Steam app id), e.g. "1623730". Used to find the game and to launch it through Steam.'),
        projectRoot: z
            .string()
            .min(1)
            .max(100)
            .regex(/^[^\\/:*?"<>|]+$/, 'must be a single folder name, e.g. "Pal"')
            .describe('The Unreal project folder inside the install folder (the one with Content/Paks), e.g. "Pal".'),
        exe: z
            .string()
            .min(1)
            .max(100)
            .regex(/^[^\\:*?"<>|]+$/, 'must be an exe path relative to the install folder')
            .refine((exe) => !exe.toLowerCase().endsWith('.exe'), 'leave out the ".exe" extension')
            .refine((exe) => !exe.split('/').includes('..') && !exe.startsWith('/'), 'must stay inside the install folder')
            .describe('The game exe relative to the install folder, WITHOUT ".exe", e.g. "Palworld".'),
        pathPattern: z
            .string()
            .min(1)
            .max(200)
            .refine(isValidRegex, 'must be a valid regular expression')
            .optional()
            .describe('Regular expression the install path must match (forward slashes, case-insensitive), to tell a demo from the full game.'),
        launchViaStore: z.boolean().optional().describe('Launch through the store client (steam://rungameid/<appId>) instead of the exe. Needs appId.'),
    })
    .refine((target) => !target.launchViaStore || !!target.appId, { message: 'launchViaStore needs an appId', path: ['launchViaStore'] })
    .describe('Where the game lives on one store.');

const httpsUrl = z.url({ protocol: /^https$/, error: 'must be an https:// link' });

const githubSourceSchema = z
    .strictObject({
        type: z.literal('github'),
        repo: z
            .string()
            .max(140)
            .regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/, 'must be "owner/name", e.g. "UE4SS-RE/RE-UE4SS"')
            .refine((repo) => !repo.split('/').includes('..'), 'must be "owner/name"')
            .describe('GitHub repository, "owner/name".'),
        tag: z
            .string()
            .regex(/^[\w.+-]{1,100}$/, 'must be a release tag, e.g. "v3.0.1"')
            .optional()
            .describe('Release tag, e.g. "v3.0.1" or "experimental-latest". Leave out for the latest release.'),
        asset: z
            .string()
            .min(1)
            .max(MAX_ASSET_PATTERN, `must be at most ${MAX_ASSET_PATTERN} characters`)
            .refine(isValidRegex, 'must be a valid regular expression')
            .optional()
            .describe('Regular expression (case-insensitive) picking the release file by name, e.g. "^UE4SS_v3\\\\.0\\\\.1\\\\.zip$". Default: the first .zip.'),
    })
    .describe('A GitHub release file.');

const nexusSourceSchema = z
    .strictObject({
        type: z.literal('nexus'),
        game: z
            .string()
            .regex(NEXUS_GAME, 'must be a Nexus Mods game domain, e.g. "site" or "palworld"')
            .describe('Nexus Mods game domain of the page: nexusmods.com/<game>/mods/<modId>. Modding tools live under "site".'),
        modId: z.number().int().positive().max(2_147_483_647).describe('Mod id from the page link.'),
        fileId: z.number().int().positive().max(2_147_483_647).optional().describe('A specific file. Leave out for the newest main file.'),
    })
    .describe('A file of a Nexus Mods page. Direct downloads need Nexus Premium; other users get a "Mod manager download" button link.');

const urlSourceSchema = z
    .strictObject({
        type: z.literal('url'),
        url: httpsUrl.describe('An https download link to the archive.'),
        version: z.string().min(1).max(100).optional().describe('Version label shown in the app. Default: the file name.'),
    })
    .describe('A fixed https download link.');

const sourceSchema = z
    .discriminatedUnion('type', [githubSourceSchema, nexusSourceSchema, urlSourceSchema])
    .describe('Where the loader is downloaded from: "github", "nexus" or "url".');

const patchesSchema = z
    .record(
        z
            .string()
            .min(1)
            .max(260)
            .refine((p) => !/^[\\/]|^[a-z]:|(^|[\\/])\.\.([\\/]|$)/i.test(p), 'patch paths must be relative to the install folder'),
        httpsUrl,
    )
    .describe('Files overwritten after install: "path/relative/to/install/folder": "https://…".');

const settingsSchema = z
    .record(
        z.string().regex(/^[\w ]+\.[\w ]+$/, 'setting keys look like "Section.Key"'),
        z.union([z.string().max(260), z.number(), z.boolean()]),
    )
    .describe('UE4SS-settings.ini values set after install: "Section.Key": value.');

/** Fields every loader entry has. */
const loaderBase = {
    enabled: z.boolean().optional().describe('false hides this loader from the app entirely (not offered, not shown). Default true.'),
    required: z.boolean().optional().describe('Mods for this game generally need this loader (the app warns while it is missing). Default false.'),
    source: sourceSchema.optional().describe('Where to download the loader. Use either source or sources.'),
    sources: z
        .array(sourceSchema)
        .min(1, 'needs at least one source')
        .max(8)
        .optional()
        .describe('Download locations tried in order until one works, e.g. Nexus first and GitHub as the fallback. Use either source or sources.'),
};

const oneSource = <T extends { source?: unknown; sources?: unknown[] }>(entry: T, ctx: z.RefinementCtx): void => {
    if (entry.source !== undefined && entry.sources !== undefined) ctx.addIssue({ code: 'custom', path: ['sources'], message: 'use either source or sources, not both' });
    if (entry.source === undefined && entry.sources === undefined) ctx.addIssue({ code: 'custom', path: ['source'], message: 'needs a source (or a sources list)' });
};

const ue4ssSchema = z
    .strictObject({
        ...loaderBase,
        stripArchiveRoot: z.boolean().optional().describe('The archive has one wrapping folder that must be skipped (some UE4SS forks).'),
        patches: patchesSchema.optional(),
        settings: settingsSchema.optional(),
    })
    .superRefine(oneSource)
    .describe('UE4SS (RE-UE4SS), installed into the game\'s Binaries folder.');

const dnaSchema = z
    .strictObject(loaderBase)
    .superRefine(oneSource)
    .describe('DNA:UE, installed into the game\'s project folder (version.dll beside the exe, DNA\\ beside Binaries and Content).');

const modloadersSchema = z
    .strictObject({ ue4ss: ue4ssSchema.optional(), dna: dnaSchema.optional() })
    .describe('Mod loaders this variant supports, keyed by loader. They are offered in the order written here.');

const variantSchema = z
    .strictObject({
        platforms: z
            .strictObject({
                steam: platformTargetSchema.optional(),
                epic: platformTargetSchema.optional(),
                xbox: platformTargetSchema.optional(),
            })
            .refine((p) => Object.values(p).some(Boolean), 'needs at least one of steam, epic, xbox')
            .describe('Store layouts. An Epic install uses the steam layout when there is no epic entry.'),
        modloaders: modloadersSchema.optional(),
    })
    .describe('One edition of the game.');

export const gameConfigSchema = z
    .strictObject({
        $schema: z.string().max(500).optional().describe('Path to this schema, for editor completion: "../game.schema.json".'),
        name: z.string().trim().min(1).max(80).describe('Display name, e.g. "Palworld".'),
        description: z.string().trim().max(1000).optional().describe('Short blurb shown on the Play page (plain text).'),
        nexusSlug: z
            .string()
            .regex(/^[a-z0-9]{1,80}$/, 'must be the Nexus Mods game domain, e.g. "palworld"')
            .nullable()
            .optional()
            .describe('Nexus Mods game domain (nexusmods.com/<slug>), e.g. "palworld". Leave out or null when the game has no Nexus page.'),
        appNexusModId: z.number().int().positive().optional().describe("Nexus mod id of UE Mod Hub's own page for this game, if any."),
        defaultTheme: z
            .string()
            .regex(/^[\w-]{1,40}$/, 'must be a built-in theme id, e.g. "pals"')
            .optional()
            .describe('Built-in theme id that "Match my game" uses when the folder has no theme.css, e.g. "pals".'),
        art: z
            .strictObject({
                card: imageFile.nullable().optional().describe('Key art for the game card, e.g. "card.webp". null for none.'),
                backgrounds: z
                    .array(imageFile)
                    .max(MAX_BACKGROUNDS, `at most ${MAX_BACKGROUNDS} backgrounds`)
                    .optional()
                    .describe('Backdrop images, in order, e.g. ["bg1.webp", "bg2.webp"].'),
            })
            .optional()
            .describe('Only needed for unusual file names: card.* and bg*.* in this folder are found automatically.'),
        variants: z
            .strictObject({ game: variantSchema.optional(), demo: variantSchema.optional(), server: variantSchema.optional() })
            .refine((v) => Object.values(v).some(Boolean), 'needs at least one of game, demo, server')
            .describe('The full game, its demo and/or its dedicated server.'),
    })
    .meta({
        title: 'UE Mod Hub game config',
        description: 'games/<gameKey>/game.json - one Unreal Engine game. The folder name is the game key. Generated from src/main/games/catalog/schema.ts.',
    });

export type GameConfig = z.infer<typeof gameConfigSchema>;

/**
 * Keywords an editor needs for completion and hover help. Everything else zod can emit (length
 * limits, patterns, numeric bounds) is enforced by the app when it loads a config, with a readable
 * error, so it would only be noise in the schema file.
 */
const KEPT_KEYWORDS = new Set(['$schema', 'title', 'description', 'type', 'enum', 'const', 'properties', 'required', 'additionalProperties', 'items', 'anyOf', 'oneOf']);

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
const isObject = (value: Json | undefined): value is { [key: string]: Json } => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Drops every keyword outside KEPT_KEYWORDS. */
function slim(node: Json): Json {
    if (Array.isArray(node)) return node.map(slim);
    if (!isObject(node)) return node;
    const out: { [key: string]: Json } = {};
    for (const [key, value] of Object.entries(node)) {
        if (!KEPT_KEYWORDS.has(key)) continue;
        // `properties` maps field names to schemas: keep every field, slim each schema
        out[key] = key === 'properties' && isObject(value) ? Object.fromEntries(Object.entries(value).map(([name, schema]) => [name, slim(schema)])) : slim(value);
    }
    return out;
}

/** The shapes that repeat in a config, recognised by a field only they have. */
function sharedShapeName(node: { [key: string]: Json }): string | null {
    const properties = node['properties'];
    if (isObject(properties)) {
        if ('platforms' in properties) return 'variant';
        if ('projectRoot' in properties) return 'platform';
        return null;
    }
    const options = node['oneOf'] ?? node['anyOf'];
    const isSource = (option: Json): boolean => isObject(option) && isObject(option['properties']) && 'type' in option['properties'];
    return Array.isArray(options) && options.length > 1 && options.every(isSource) ? 'source' : null;
}

/** Replaces the repeated variant / platform / source shapes with one shared definition each. */
function share(root: { [key: string]: Json }): { [key: string]: Json } {
    const definitions: { [key: string]: Json } = {};
    const visit = (node: Json): Json => {
        if (Array.isArray(node)) return node.map(visit);
        if (!isObject(node)) return node;
        const out: { [key: string]: Json } = {};
        for (const [key, value] of Object.entries(node)) {
            out[key] = key === 'properties' && isObject(value) ? Object.fromEntries(Object.entries(value).map(([name, schema]) => [name, visit(schema)])) : visit(value);
        }
        const name = sharedShapeName(out);
        if (!name) return out;
        // the first occurrence becomes the definition; where it is used keeps no copy of its own
        definitions[name] ??= out;
        return { $ref: `#/definitions/${name}` };
    };
    const result = visit(root) as { [key: string]: Json };
    return { ...result, definitions };
}

/** One-line JSON with a space after separators. */
function oneLine(value: Json): string {
    if (Array.isArray(value)) return `[${value.map(oneLine).join(', ')}]`;
    if (!isObject(value)) return JSON.stringify(value);
    const entries = Object.entries(value).map(([key, item]) => `${JSON.stringify(key)}: ${oneLine(item)}`);
    return entries.length > 0 ? `{ ${entries.join(', ')} }` : '{}';
}

/** JSON with every object or array that fits printed on one line, so the file stays short and readable. */
function compactJson(value: Json, indent = '', prefix = 0, width = 220): string {
    if (!isObject(value) && !Array.isArray(value)) return JSON.stringify(value);
    const flat = oneLine(value);
    if (indent.length + prefix + flat.length <= width) return flat;
    const inner = `${indent}    `;
    if (Array.isArray(value)) return `[\n${value.map((item) => inner + compactJson(item, inner, 0, width)).join(',\n')}\n${indent}]`;
    return `{\n${Object.entries(value)
        .map(([key, item]) => `${inner}${JSON.stringify(key)}: ${compactJson(item, inner, key.length + 4, width)}`)
        .join(',\n')}\n${indent}}`;
}

/**
 * The JSON Schema written to resources/games/game.schema.json (draft-07, so every editor understands
 * it). It exists for editor completion and hover help only; the app validates with the zod schema.
 */
export function gameConfigJsonSchema(): Record<string, unknown> {
    const full = z.toJSONSchema(gameConfigSchema, { target: 'draft-7', io: 'input' }) as { [key: string]: Json };
    return share(slim(full) as { [key: string]: Json });
}

/** Text of resources/games/game.schema.json. */
export function gameConfigJsonSchemaText(): string {
    return `${compactJson(gameConfigJsonSchema() as { [key: string]: Json })}\n`;
}

/** Readable one-line messages for a failed parse, e.g. `variants.game.platforms.steam: unknown field "foo"`. */
export function describeIssues(error: z.ZodError): string[] {
    return error.issues.map((issue) => {
        const where = issue.path.length > 0 ? issue.path.map(String).join('.') : '(top level)';
        if (issue.code === 'unrecognized_keys') {
            const keys = issue.keys.map((k) => `"${k}"`).join(', ');
            return `${where}: unknown field${issue.keys.length > 1 ? 's' : ''} ${keys}`;
        }
        if (issue.code === 'invalid_key') return `${where}: ${issue.issues.map((inner) => inner.message).join(', ')}`;
        if (issue.code === 'invalid_union' && issue.path.at(-1) === 'type') return `${where}: must be "github", "nexus" or "url"`;
        if (issue.code === 'invalid_union' && issue.errors.length === 0) return `${where}: needs a "type" of "github", "nexus" or "url"`;
        if (issue.code === 'invalid_type' && /received undefined$/.test(issue.message)) return `${where}: is required`;
        return `${where}: ${issue.message}`;
    });
}

function toTarget(target: z.infer<typeof platformTargetSchema>): PlatformTarget {
    const out: PlatformTarget = { appId: target.appId ?? null, projectRoot: target.projectRoot, exe: target.exe };
    if (target.pathPattern) out.pathPattern = target.pathPattern;
    if (target.launchViaStore) out.launchViaStore = true;
    return out;
}

function toSource(source: z.infer<typeof sourceSchema>): ModloaderSource {
    switch (source.type) {
        case 'github': {
            const out: ModloaderSource = { type: 'github', repo: source.repo };
            if (source.tag) out.tag = source.tag;
            if (source.asset) out.asset = source.asset;
            return out;
        }
        case 'nexus': {
            const out: ModloaderSource = { type: 'nexus', game: source.game, modId: source.modId };
            if (source.fileId) out.fileId = source.fileId;
            return out;
        }
        case 'url': {
            const out: ModloaderSource = { type: 'url', url: source.url };
            if (source.version) out.version = source.version;
            return out;
        }
    }
}

type LoaderEntry = z.infer<typeof ue4ssSchema> | z.infer<typeof dnaSchema>;

function toSpec(kind: ModloaderKind, entry: LoaderEntry): ModloaderSpec {
    const sources = (entry.sources ?? (entry.source ? [entry.source] : [])).map(toSource);
    const out: ModloaderSpec = { kind, required: entry.required ?? false, sources, patches: {}, settings: {} };
    if ('patches' in entry && entry.patches) out.patches = entry.patches;
    if ('settings' in entry && entry.settings) out.settings = entry.settings;
    if ('stripArchiveRoot' in entry && entry.stripArchiveRoot) out.stripArchiveRoot = true;
    return out;
}

/** Loader kinds in the order the raw JSON lists them (zod's output follows the schema's key order). */
function rawLoaderOrder(raw: unknown, variant: Variant): ModloaderKind[] {
    const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
    const variants = isObject(raw) ? raw['variants'] : undefined;
    const def = isObject(variants) ? variants[variant] : undefined;
    const loaders = isObject(def) ? def['modloaders'] : undefined;
    const order = isObject(loaders) ? Object.keys(loaders).filter((k): k is ModloaderKind => (MODLOADER_KINDS as readonly string[]).includes(k)) : [];
    return [...order, ...MODLOADER_KINDS.filter((kind) => !order.includes(kind))];
}

/**
 * The variants part of a validated config, in the shape the rest of main uses. Loaders with
 * `enabled: false` are dropped here, so the rest of the app never sees them. `raw` (the parsed JSON
 * before validation) keeps the loaders in the order the file lists them.
 */
export function toVariants(config: GameConfig, raw?: unknown): Partial<Record<Variant, GameVariantDefinition>> {
    const variants: Partial<Record<Variant, GameVariantDefinition>> = {};
    for (const [variant, def] of Object.entries(config.variants) as [Variant, z.infer<typeof variantSchema> | undefined][]) {
        if (!def) continue;
        const platforms: Partial<Record<Platform, PlatformTarget>> = {};
        for (const [platform, target] of Object.entries(def.platforms) as [Platform, z.infer<typeof platformTargetSchema> | undefined][]) {
            if (target) platforms[platform] = toTarget(target);
        }
        const modloaders: ModloaderSpec[] = [];
        for (const kind of rawLoaderOrder(raw, variant)) {
            const entry = def.modloaders?.[kind];
            if (entry && entry.enabled !== false) modloaders.push(toSpec(kind, entry));
        }
        variants[variant] = { platforms, modloaders };
    }
    return variants;
}
