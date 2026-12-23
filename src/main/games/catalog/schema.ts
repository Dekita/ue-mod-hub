/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/catalog/schema.ts
* 
* Defines and validates the game.json format, reporting problems by file and field.
* 
* Format of a hand-written `games/<key>/game.json`, and the only place it is defined: the app
* validates every config against this when it loads and reports problems by file and field.
* Electron-free.
* 
*/
import { z } from 'zod';
import type {
    GameInstallRules,
    GameVariantDefinition,
    InstallFileRule,
    InstallFramework,
    InstallTarget,
    InstallUnitRule,
    ModloaderKind,
    ModloaderSource,
    ModloaderSpec,
    Platform,
    PlatformTarget,
    Variant,
} from '@shared/types';
import { FACT_NAMES, LOADER_NEEDS, isPlainSubPath } from '@shared/install-rules';
import { isAppOwnedPath } from '../../game-files/app-files';
import { MAX_PATTERN_LENGTH, patternProblem } from './safe-pattern';

/**
 * A game key: the name of the config's folder. Never a name Windows keeps for a device ("con", "nul",
 * "com1"…): a folder of that name can not be made, or opens the device instead.
 */
export const GAME_KEY_PATTERN = /^(?!(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$)[a-z0-9][a-z0-9-]{0,39}$/;
export const IMAGE_EXTENSIONS = ['webp', 'png', 'jpg', 'jpeg'] as const;
export const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
export const MAX_BACKGROUNDS = 9;
export const MAX_CONFIG_BYTES = 256 * 1024;
export const MODLOADER_KINDS: readonly ModloaderKind[] = ['ue4ss', 'dna'];
/** Same rule as nxm:// link game slugs (src/main/nexus/nxm.ts). */
const NEXUS_GAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** A plain file name inside the game's folder: no separators, no `..`, no leading dot. */
const PLAIN_FILE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_\-. ]{0,99}$/;

export function isPlainFileName(name: string): boolean {
    return PLAIN_FILE_NAME.test(name) && !name.includes('..') && !name.endsWith('.') && !name.endsWith(' ');
}

export function isImageFileName(name: string): boolean {
    const ext = name.toLowerCase().split('.').pop() ?? '';
    return isPlainFileName(name) && (IMAGE_EXTENSIONS as readonly string[]).includes(ext);
}

/**
 * A pattern of a config (see safe-pattern.ts): the usual regular-expression syntax, without the parts
 * that can not be matched in a bounded time. The message names what is wrong with it.
 */
const safePatternSchema = z
    .string()
    .min(1)
    .max(MAX_PATTERN_LENGTH, `must be at most ${MAX_PATTERN_LENGTH} characters`)
    .superRefine((source, ctx) => {
        if (source.length > MAX_PATTERN_LENGTH) return;
        const problem = patternProblem(source);
        if (problem) ctx.addIssue({ code: 'custom', message: `is not a pattern the app can use: it ${problem}` });
    });

/** Why a patch may not go to `path`, or null: it leaves the install folder, or is one of the app's own files in it. */
export function patchPathProblem(path: string): string | null {
    if (/^[\\/]|^[a-z]:|(^|[\\/])\.\.([\\/]|$)/i.test(path)) return 'patch paths must be relative to the install folder';
    // As Windows reads it: either slash, no empty or "." parts, and no dots or spaces at the end of a name.
    const segments = path
        .split(/[\\/]/)
        .map((segment) => segment.replace(/[. ]+$/, ''))
        .filter((segment) => segment !== '');
    if (segments.length === 0 || /[:*?"<>|\u0000-\u001f]/.test(path)) return 'patch paths must name a file in the install folder';
    if (isAppOwnedPath(segments.join('/'))) return "patch paths must not be one of the app's own files (uemodhub.*, palhub.config.json)";
    return null;
}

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
            // "." and ".." are the install folder and its parent; Windows also drops trailing dots and spaces, which turns ".. " into "..".
            .refine((name) => !/^\.+$/.test(name.trim()) && !/[. ]$/.test(name), 'must be a folder inside the install folder, not "." or ".." (and not end with "." or a space)')
            .describe('The Unreal project folder inside the install folder (the one with Content/Paks), e.g. "Pal".'),
        exe: z
            .string()
            .min(1)
            .max(100)
            .regex(/^[^\\:*?"<>|]+$/, 'must be an exe path relative to the install folder')
            .refine((exe) => !exe.toLowerCase().endsWith('.exe'), 'leave out the ".exe" extension')
            .refine((exe) => !exe.split('/').includes('..') && !exe.startsWith('/'), 'must stay inside the install folder')
            .describe('The game exe relative to the install folder, WITHOUT ".exe", e.g. "Palworld".'),
        pathPattern: safePatternSchema
            .optional()
            .describe('Regular expression the install path must match (forward slashes, case-insensitive), to tell a demo from the full game.'),
        launchViaStore: z.boolean().optional().describe('Launch through the store client (steam://rungameid/<appId>) instead of the exe. Needs appId.'),
    })
    .refine((target) => !target.launchViaStore || !!target.appId, { message: 'launchViaStore needs an appId', path: ['launchViaStore'] })
    .describe('Where the game lives on one store.');

const httpsUrl = z.url({ protocol: /^https$/, error: 'must be an https:// link' });

const sha256 = z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, 'must be a SHA-256: 64 hex characters')
    .transform((value) => value.toLowerCase());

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
        asset: safePatternSchema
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
        sha256: sha256.optional().describe('SHA-256 of the archive (64 hex characters). When given, a download that does not match is refused.'),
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
            .superRefine((path, ctx) => {
                const problem = patchPathProblem(path);
                if (problem) ctx.addIssue({ code: 'custom', message: problem });
            }),
        z.union(
            [
                httpsUrl,
                z.strictObject({
                    url: httpsUrl.describe('An https download link to the file.'),
                    sha256: sha256.optional().describe('SHA-256 of the file (64 hex characters). When given, a download that does not match is refused.'),
                }),
            ],
            { error: 'must be an https:// link, or { "url": "https://…", "sha256": "…" }' },
        ),
    )
    .describe('Files overwritten after install: "path/relative/to/install/folder": "https://…", or { "url": "https://…", "sha256": "…" } to also check the download.');

/**
 * A setting value that names a place outside the game folder: a rooted or drive path, or one that climbs
 * with "..". UE4SS takes folders from its settings (Overrides.ModsFolderPath is where it loads mods
 * from), and a config must not be able to point those anywhere else on the computer.
 */
export function leavesGameFolder(value: string): boolean {
    // Quotes and spaces around the value in any order: `" C:\x"` is still C:\x to what reads the ini.
    const text = value.replace(/^[\s"']+/, '').replace(/[\s"']+$/, '');
    return /^[\\/]/.test(text) || /^[a-z]:/i.test(text) || text.split(/[\\/]/).some((segment) => segment.trim() === '..');
}

const settingsSchema = z
    .record(
        z.string().regex(/^[\w ]+\.[\w ]+$/, 'setting keys look like "Section.Key"'),
        z.union([
            z
                .string()
                .max(260)
                .refine((value) => !/[\u0000-\u001f\u007f]/.test(value), 'must be one line of plain text')
                .refine((value) => !leavesGameFolder(value), 'must not be a path outside the game folder (no drive or rooted paths, no "..")'),
            z.number(),
            z.boolean(),
        ]),
    )
    .describe('UE4SS-settings.ini values set after install: "Section.Key": value. A path value must stay inside the game folder.');

const partSchema = z
    .strictObject({
        id: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/, 'must be a short lowercase id, e.g. "profile"').describe('Stable id of the part, e.g. "profile".'),
        name: z.string().min(1).max(80).describe('Shown in the app, e.g. "Stellar Blade profile".'),
        source: sourceSchema.optional().describe('Where to download the part. Use either source or sources.'),
        sources: z.array(sourceSchema).min(1, 'needs at least one source').max(8).optional().describe('Download locations tried in order. Use either source or sources.'),
        detect: z
            .string()
            .min(1)
            .max(260)
            .refine((p) => !/^[\\/]|^[a-z]:|(^|[\\/])\.\.([\\/]|$)/i.test(p), 'must be relative to the project folder')
            .refine((p) => !p.split(/[\\/]/).slice(0, -1).some((segment) => segment.includes('*')), '"*" is only allowed in the file name')
            .optional()
            .describe('A file that shows the part is there, relative to the project folder; "*" may be used in the file name, e.g. "DNA/Profiles/StellarBlade.*.json".'),
    })
    .superRefine((entry, ctx) => {
        if (entry.source !== undefined && entry.sources !== undefined) ctx.addIssue({ code: 'custom', path: ['sources'], message: 'use either source or sources, not both' });
        if (entry.source === undefined && entry.sources === undefined) ctx.addIssue({ code: 'custom', path: ['source'], message: 'needs a source (or a sources list)' });
    })
    .describe("A further download the loader needs for this game, installed after it (e.g. DNA's per-game profile).");

/** Fields every loader entry has. */
const loaderBase = {
    enabled: z.boolean().optional().describe('false stops the app offering this loader; it is only shown when its files are found installed (by hand). Default true.'),
    required: z.boolean().optional().describe('Mods for this game generally need this loader (the app warns while it is missing). Default false.'),
    source: sourceSchema.optional().describe('Where to download the loader. Use either source or sources.'),
    sources: z
        .array(sourceSchema)
        .min(1, 'needs at least one source')
        .max(8)
        .optional()
        .describe('Download locations tried in order until one works, e.g. Nexus first and GitHub as the fallback. Use either source or sources.'),
    parts: z
        .array(partSchema)
        .max(4)
        .refine((parts) => new Set(parts.map((p) => p.id)).size === parts.length, 'part ids must be unique')
        .optional()
        .describe('Further downloads the loader needs for this game, installed after it in this order.'),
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

// ───────────────────────────── install rules ─────────────────────────────

const INSTALL_TARGETS = [
    'gameRoot',
    'projectRoot',
    'binaries',
    'content',
    'paks',
    'pakMods',
    'logicMods',
    'ue4ssMods',
    'dnaMods',
    'dnaPatches',
    'movies',
    'splash',
] as const satisfies readonly Exclude<InstallTarget, 'auto'>[];
const RULE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

const targetSchema = z.enum(INSTALL_TARGETS).describe(`An install target: ${INSTALL_TARGETS.join(', ')}.`);
const extListSchema = z
    .array(z.string().regex(/^\.?[A-Za-z0-9]{1,10}$/, 'must be a file extension such as "pak"'))
    .min(1)
    .max(30)
    .transform((list) => list.map((ext) => ext.replace(/^\./, '').toLowerCase()))
    .describe('File extensions without the dot, e.g. ["pak", "utoc", "ucas"].');
const globSchema = z
    .string()
    .min(1)
    .max(200)
    .regex(/^[^\\:<>|"]+$/, 'use forward slashes; no drive letters')
    .describe('Pattern on paths inside the archive: ** any folders, * any part of a name, ? one character. Case-insensitive.');
const subSchema = z
    .string()
    .refine(isPlainSubPath, 'must be plain folder names separated by "/", e.g. "PalSchema/mods" (no "..")')
    .describe('Sub-folder of the target, e.g. "PalSchema/mods".');
const ruleIdSchema = z.string().regex(RULE_ID, 'lower-case letters, digits and "-", up to 40 characters').describe('Name of the rule, shown in the app as "game:<id>".');
const needsSchema = z.string().min(1).max(40).describe('"ue4ss", "dna" or a key of `frameworks`: what a mod needs when this rule places one of its files.');
const fileNameList = z
    .array(z.string().regex(/^[^\\/:*?"<>|]{1,64}$/, 'must be a single file or folder name'))
    .min(1)
    .max(20);

const fileRuleSchema = z
    .strictObject({
        id: ruleIdSchema.optional(),
        match: globSchema.optional(),
        ext: extListSchema.optional(),
        fact: z.enum(FACT_NAMES as [string, ...string[]]).optional().describe(`Only when this fact holds for the archive: ${FACT_NAMES.join(', ')}.`),
        besidePak: z.boolean().optional().describe('Only for files in the same archive folder as a pak.'),
        nonEmpty: z.boolean().optional().describe('Only for files that are not empty.'),
        to: targetSchema,
        sub: subSchema.optional(),
        flatten: z.boolean().optional().describe('Drop the archive folders and keep only the file name.'),
        needs: needsSchema.optional(),
    })
    .refine((rule) => rule.match !== undefined || rule.ext !== undefined, { message: 'needs a "match" pattern or an "ext" list', path: ['match'] })
    .describe('Sends loose files (outside any known game folder) to a target. Tried before the built-in rules; the first match wins.');

const unitRuleSchema = z
    .strictObject({
        id: ruleIdSchema.optional(),
        marker: fileNameList.optional().describe('File names that mark the folder they are in as one mod, e.g. ["mod.json"].'),
        markerFolder: fileNameList.optional().describe('Folder names that mark their parent folder as one mod, e.g. ["blueprints", "raw"].'),
        anyExt: extListSchema.optional().describe('Only when some file of the folder has one of these extensions.'),
        onlyExt: extListSchema.optional().describe('Only when every file of the folder (docs and pictures aside) has one of these extensions.'),
        to: targetSchema,
        sub: subSchema.optional(),
        needs: needsSchema.optional(),
    })
    .refine((rule) => rule.marker !== undefined || rule.markerFolder !== undefined, { message: 'needs a "marker" or a "markerFolder" list', path: ['marker'] })
    .describe('Installs the folder holding a marker as one mod: <target>/<sub>/<folder name>/…');

const frameworkSchema = z
    .strictObject({
        name: z.string().trim().min(1).max(80).describe('Display name, e.g. "PalSchema".'),
        nexusModId: z.number().int().positive().max(2_147_483_647).optional().describe("The framework's Nexus Mods page on this game's domain."),
        providedBy: z
            .array(z.strictObject({ in: targetSchema, path: subSchema.describe("One of the framework's own files inside the target, e.g. \"PalSchema/dlls/main.dll\" (a folder may be created by the mods that use it).") }))
            .min(1)
            .max(10)
            .describe('Any of these existing means the framework is installed.'),
    })
    .describe('A mod other mods depend on.');

const installSchema = z
    .strictObject({
        junk: z.array(globSchema).max(50).optional().describe('Files never installed, e.g. ["**/*.bak"].'),
        roots: z
            .record(z.string().regex(/^[^\\/:*?"<>|]{1,64}$/, 'must be a single folder name'), targetSchema)
            .optional()
            .describe('Folder names that, at the top of an archive, mean "this goes into <target>", e.g. { "ModsContent": "pakMods" }.'),
        units: z.array(unitRuleSchema).max(30).optional(),
        files: z.array(fileRuleSchema).max(50).optional(),
        targetNeeds: z
            .partialRecord(targetSchema, needsSchema.nullable())
            .optional()
            .describe('What files in a target need, replacing the built-in "ue4ssMods/logicMods need ue4ss, dnaMods/dnaPatches need dna". null = nothing.'),
        frameworks: z.record(z.string().regex(RULE_ID, 'framework keys use lower-case letters, digits and "-"'), frameworkSchema).optional(),
    })
    .superRefine((install, ctx) => {
        const known = new Set<string>([...LOADER_NEEDS, ...Object.keys(install.frameworks ?? {})]);
        const check = (needs: string | null | undefined, path: (string | number)[]): void => {
            if (needs && !known.has(needs)) ctx.addIssue({ code: 'custom', path, message: `"${needs}" is not "ue4ss", "dna" or a key of frameworks` });
        };
        install.units?.forEach((rule, i) => check(rule.needs, ['units', i, 'needs']));
        install.files?.forEach((rule, i) => check(rule.needs, ['files', i, 'needs']));
        for (const [target, needs] of Object.entries(install.targetNeeds ?? {})) check(needs, ['targetNeeds', target]);
        const ids = new Set<string>();
        for (const [list, rules] of [['units', install.units ?? []], ['files', install.files ?? []]] as const) {
            rules.forEach((rule, i) => {
                if (!rule.id) return;
                if (ids.has(rule.id)) ctx.addIssue({ code: 'custom', path: [list, i, 'id'], message: `rule id "${rule.id}" is used twice` });
                ids.add(rule.id);
            });
        }
    })
    .describe("Extra install rules for this game's mods, tried before the built-in Unreal rules.");

/**
 * Keys older game.json files may still carry that the app no longer reads. They are dropped before
 * validation, so those configs keep loading under the strict schema. `defaultTheme`: a game's
 * colours are now the theme.css in its folder.
 */
export const RETIRED_CONFIG_KEYS = ['defaultTheme'] as const;

export function withoutRetiredKeys(json: unknown): unknown {
    if (!json || typeof json !== 'object' || Array.isArray(json)) return json;
    const copy: Record<string, unknown> = { ...(json as Record<string, unknown>) };
    for (const key of RETIRED_CONFIG_KEYS) delete copy[key];
    return copy;
}

export const gameConfigSchema = z
    .strictObject({
        name: z.string().trim().min(1).max(80).describe('Display name, e.g. "Palworld".'),
        description: z.string().trim().max(1000).optional().describe('Short blurb shown on the Play page (plain text).'),
        nexusSlug: z
            .string()
            .regex(/^[a-z0-9]{1,80}$/, 'must be the Nexus Mods game domain, e.g. "palworld"')
            .nullable()
            .optional()
            .describe('Nexus Mods game domain (nexusmods.com/<slug>), e.g. "palworld". Leave out or null when the game has no Nexus page.'),
        appNexusModId: z.number().int().positive().optional().describe("Nexus mod id of UE Mod Hub's own page for this game, if any."),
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
        install: installSchema.optional(),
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
            if (source.sha256) out.sha256 = source.sha256;
            return out;
        }
    }
}

type LoaderEntry = z.infer<typeof ue4ssSchema> | z.infer<typeof dnaSchema>;

function toSpec(kind: ModloaderKind, entry: LoaderEntry): ModloaderSpec {
    const sources = (entry.sources ?? (entry.source ? [entry.source] : [])).map(toSource);
    const out: ModloaderSpec = { kind, required: entry.required ?? false, sources, patches: {}, settings: {} };
    if ('patches' in entry && entry.patches) {
        const hashes: Record<string, string> = {};
        for (const [path, patch] of Object.entries(entry.patches)) {
            out.patches[path] = typeof patch === 'string' ? patch : patch.url;
            if (typeof patch !== 'string' && patch.sha256) hashes[path] = patch.sha256;
        }
        if (Object.keys(hashes).length > 0) out.patchHashes = hashes;
    }
    if ('settings' in entry && entry.settings) out.settings = entry.settings;
    if ('stripArchiveRoot' in entry && entry.stripArchiveRoot) out.stripArchiveRoot = true;
    if (entry.parts?.length) {
        out.parts = entry.parts.map((part) => ({
            id: part.id,
            name: part.name,
            sources: (part.sources ?? (part.source ? [part.source] : [])).map(toSource),
            ...(part.detect ? { detect: part.detect.replace(/\\/g, '/') } : {}),
        }));
    }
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
 * `enabled: false` go to `hiddenModloaders`: never offered, only reported when found installed. `raw`
 * (the parsed JSON before validation) keeps the loaders in the order the file lists them.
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
        const hidden: ModloaderSpec[] = [];
        for (const kind of rawLoaderOrder(raw, variant)) {
            const entry = def.modloaders?.[kind];
            if (entry) (entry.enabled === false ? hidden : modloaders).push(toSpec(kind, entry));
        }
        variants[variant] = hidden.length ? { platforms, modloaders, hiddenModloaders: hidden } : { platforms, modloaders };
    }
    return variants;
}

/** The game's install rules in the shape the installer uses: rule ids prefixed with "game:". */
export function toInstallRules(config: GameConfig): GameInstallRules | undefined {
    const install = config.install;
    if (!install) return undefined;
    const out: GameInstallRules = {};
    if (install.junk) out.junk = install.junk;
    if (install.roots) out.roots = install.roots;
    if (install.units) {
        out.units = install.units.map((rule, i): InstallUnitRule => ({ ...rule, id: `game:${rule.id ?? `units-${i + 1}`}` }));
    }
    if (install.files) {
        out.files = install.files.map((rule, i): InstallFileRule => ({ ...rule, fact: rule.fact as InstallFileRule['fact'], id: `game:${rule.id ?? `files-${i + 1}`}` }));
    }
    if (install.targetNeeds) out.targetNeeds = install.targetNeeds;
    if (install.frameworks) out.frameworks = install.frameworks as Record<string, InstallFramework>;
    return out;
}
