/**
 * Schema of a hand-written `games/<key>/game.json`. Electron-free.
 * Keep resources/games/game.schema.json in sync with this file (a test checks the field names).
 */
import { z } from 'zod';
import type { GameVariantDefinition, ModloaderSpec, Platform, PlatformTarget, Variant } from '@shared/types';

export const GAME_KEY_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const IMAGE_EXTENSIONS = ['webp', 'png', 'jpg', 'jpeg'] as const;
export const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
export const MAX_BACKGROUNDS = 9;
export const MAX_CONFIG_BYTES = 256 * 1024;

/** A plain file name inside the game's folder: no separators, no `..`, no leading dot. */
const PLAIN_FILE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_\-. ]{0,99}$/;

export function isPlainFileName(name: string): boolean {
    return PLAIN_FILE_NAME.test(name) && !name.includes('..') && !name.endsWith('.') && !name.endsWith(' ');
}

export function isImageFileName(name: string): boolean {
    const ext = name.toLowerCase().split('.').pop() ?? '';
    return isPlainFileName(name) && (IMAGE_EXTENSIONS as readonly string[]).includes(ext);
}

const fileName = (what: string, test: (name: string) => boolean) =>
    z.string().refine(test, { message: `must be a plain ${what} file name in this game's folder (no folders, no "..")` });

const imageFile = fileName('webp/png/jpg/jpeg', isImageFileName);
const themeFile = fileName('.css', (name) => isPlainFileName(name) && name.toLowerCase().endsWith('.css'));

const isValidRegex = (source: string): boolean => {
    try {
        new RegExp(source, 'i');
        return true;
    } catch {
        return false;
    }
};

const platformTargetSchema = z
    .strictObject({
        appId: z
            .string()
            .regex(/^\d{1,12}$/, 'must be the numeric store app id, e.g. "1623730"')
            .nullable()
            .optional(),
        projectRoot: z
            .string()
            .min(1)
            .max(100)
            .regex(/^[^\\/:*?"<>|]+$/, 'must be a single folder name, e.g. "Pal"'),
        exe: z
            .string()
            .min(1)
            .max(100)
            .regex(/^[^\\:*?"<>|]+$/, 'must be an exe path relative to the install folder')
            .refine((exe) => !exe.toLowerCase().endsWith('.exe'), 'leave out the ".exe" extension')
            .refine((exe) => !exe.split('/').includes('..') && !exe.startsWith('/'), 'must stay inside the install folder'),
        pathPattern: z.string().min(1).max(200).refine(isValidRegex, 'must be a valid regular expression').optional(),
        launchViaStore: z.boolean().optional(),
    })
    .refine((target) => !target.launchViaStore || !!target.appId, { message: 'launchViaStore needs an appId', path: ['launchViaStore'] });

const httpsUrl = z.url({ protocol: /^https$/, error: 'must be an https:// link' });

const modloaderSchema = z
    .strictObject({
        kind: z.literal('ue4ss').optional(),
        channel: z.enum(['stable', 'experimental', 'custom']),
        version: z
            .string()
            .regex(/^v\d[\w.-]*$/, 'must be a release tag like "v3.0.1"')
            .optional(),
        url: httpsUrl.optional(),
        required: z.boolean(),
        stripArchiveRoot: z.boolean().optional(),
        patches: z
            .record(
                z
                    .string()
                    .min(1)
                    .max(260)
                    .refine((p) => !/^[\\/]|^[a-z]:|(^|[\\/])\.\.([\\/]|$)/i.test(p), 'patch paths must be relative to the install folder'),
                httpsUrl,
            )
            .optional(),
        settings: z
            .record(
                z.string().regex(/^[\w ]+\.[\w ]+$/, 'setting keys look like "Section.Key"'),
                z.union([z.string().max(260), z.number(), z.boolean()]),
            )
            .optional(),
    })
    .superRefine((spec, ctx) => {
        if (spec.channel === 'stable' && !spec.version) ctx.addIssue({ code: 'custom', path: ['version'], message: 'the stable channel needs a version' });
        if (spec.channel === 'custom' && !spec.url) ctx.addIssue({ code: 'custom', path: ['url'], message: 'the custom channel needs a url' });
        if (spec.channel !== 'custom' && spec.url) ctx.addIssue({ code: 'custom', path: ['url'], message: 'url is only used by the custom channel' });
    });

const variantSchema = z.strictObject({
    platforms: z
        .strictObject({ steam: platformTargetSchema.optional(), epic: platformTargetSchema.optional(), xbox: platformTargetSchema.optional() })
        .refine((p) => Object.values(p).some(Boolean), 'needs at least one of steam, epic, xbox'),
    modloader: modloaderSchema.optional(),
});

export const gameConfigSchema = z.strictObject({
    $schema: z.string().max(500).optional(),
    name: z.string().trim().min(1).max(80),
    description: z.string().trim().max(1000).optional(),
    nexusSlug: z
        .string()
        .regex(/^[a-z0-9]{1,80}$/, 'must be the Nexus Mods game domain, e.g. "palworld"')
        .nullable()
        .optional(),
    appNexusModId: z.number().int().positive().optional(),
    hidden: z.boolean().optional(),
    defaultTheme: z
        .string()
        .regex(/^[\w-]{1,40}$/, 'must be a built-in theme id, e.g. "pals"')
        .optional(),
    theme: themeFile.optional(),
    art: z
        .strictObject({
            card: imageFile.nullable().optional(),
            backgrounds: z.array(imageFile).max(MAX_BACKGROUNDS, `at most ${MAX_BACKGROUNDS} backgrounds`).optional(),
        })
        .optional(),
    variants: z
        .strictObject({ game: variantSchema.optional(), demo: variantSchema.optional(), server: variantSchema.optional() })
        .refine((v) => Object.values(v).some(Boolean), 'needs at least one of game, demo, server'),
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

function toModloader(spec: z.infer<typeof modloaderSchema>): ModloaderSpec {
    const out: ModloaderSpec = { kind: 'ue4ss', channel: spec.channel, required: spec.required, patches: spec.patches ?? {}, settings: spec.settings ?? {} };
    if (spec.version && spec.channel === 'stable') out.version = spec.version;
    if (spec.url) out.url = spec.url;
    if (spec.stripArchiveRoot) out.stripArchiveRoot = true;
    return out;
}

/** The variants part of a validated config, in the shape the rest of main uses. */
export function toVariants(config: GameConfig): Partial<Record<Variant, GameVariantDefinition>> {
    const variants: Partial<Record<Variant, GameVariantDefinition>> = {};
    for (const [variant, def] of Object.entries(config.variants) as [Variant, z.infer<typeof variantSchema> | undefined][]) {
        if (!def) continue;
        const platforms: Partial<Record<Platform, PlatformTarget>> = {};
        for (const [platform, target] of Object.entries(def.platforms) as [Platform, z.infer<typeof platformTargetSchema> | undefined][]) {
            if (target) platforms[platform] = toTarget(target);
        }
        variants[variant] = def.modloader ? { platforms, modloader: toModloader(def.modloader) } : { platforms };
    }
    return variants;
}
