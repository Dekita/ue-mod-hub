/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/shared/settings.ts
*
* The one definition of the settings: every setting, how it is validated and what it is when it is
* missing. The strict schema, the tolerant (recovering) schema, the patch schema, the defaults and
* the patch merge are all derived from it, so a setting added here exists everywhere at once.
* Electron-free, Node-free, DOM-free.
*
*/
import { z } from 'zod';
import { DEFAULT_HEADING_FONT, DEFAULT_TEXT_FONT, TEXT_SIZES, isFontChoice } from './fonts';
import { PROXY_MODES, normaliseProxyUrl } from './proxy';
import type { Settings, SettingsPatch } from './types/settings';

/** One setting: how it is validated, and its value when missing or invalid. */
interface Field<T> {
    schema: z.ZodType<T>;
    fallback: T;
    /** False for settings changed through their own command rather than `settings.update`. */
    patchable: boolean;
}

/** A group of settings saved as one object. */
interface Section<F extends Record<string, Field<unknown>>> {
    fields: F;
    /** A rule over the whole group; `message` is what a failed update reports. */
    rule?: { check: (value: Record<string, unknown>) => boolean; message: string };
}

const field = <T>(schema: z.ZodType<T>, fallback: NoInfer<T>, patchable = true): Field<T> => ({ schema, fallback, patchable });
const section = <F extends Record<string, Field<unknown>>>(fields: F, rule?: Section<F>['rule']): Section<F> => (rule ? { fields, rule } : { fields });

const DEFINITION = {
    locale: field(z.string().min(2).max(16), 'en'),
    appearance: section({
        theme: field(z.string().min(1).max(64), 'auto'),
        background: field(z.string().min(1).max(64).nullable(), 'active:1'),
        backgroundOpacity: field(z.number().min(0).max(1), 0.35),
        // The fonts and the text size were added in 0.12: older files have none of them and get today's.
        textFont: field(z.string().max(80).refine((v) => isFontChoice(v, 'text'), 'not a font choice'), DEFAULT_TEXT_FONT),
        headingFont: field(z.string().max(80).refine((v) => isFontChoice(v, 'heading'), 'not a font choice'), DEFAULT_HEADING_FONT),
        textSize: field(z.enum(TEXT_SIZES), 'md'),
    }),
    startup: section({
        launchAtLogin: field(z.boolean(), false),
        startMinimized: field(z.boolean(), false),
        minimizeToTray: field(z.boolean(), false),
    }),
    integrations: section({
        nxmLinks: field(z.boolean(), false),
        discordRpc: field(z.boolean(), true),
        // On unless turned off, including for settings files written before the toggle existed. A saved "off" is kept.
        userCount: field(z.boolean(), true),
    }),
    updates: section({
        auto: field(z.boolean(), true),
        // Added in 0.12: older files get it off.
        checkGames: field(z.boolean(), false),
    }),
    // Added in 0.12: older files use the system proxy. A custom proxy needs a valid address; the
    // address is kept (unused) while another mode is chosen.
    network: section(
        {
            proxy: field(z.enum(PROXY_MODES), 'system'),
            proxyUrl: field(z.string().max(300), ''),
        },
        { check: (n) => n['proxy'] !== 'custom' || normaliseProxyUrl(String(n['proxyUrl'])) !== null, message: 'not a proxy address' },
    ),
    installs: section({
        skipManaged: field(z.boolean(), true),
    }),
    devtools: field(z.boolean(), false),
    onboarded: field(z.boolean(), false),
    // The default is the caller's (see defaultSettings); main also requires an absolute path.
    cacheDir: field(z.string().min(1).max(1024), '', false),
    activeGameId: field(z.string().min(1).max(200).nullable(), null, false),
};

type Node = Field<unknown> | Section<Record<string, Field<unknown>>>;
const NODES: Record<string, Node> = DEFINITION;
const isSectionNode = (node: Node): node is Section<Record<string, Field<unknown>>> => 'fields' in node;

// The definition and the documented `Settings` type must describe the same object.
type ValueOf<N> = N extends Field<infer T> ? T : N extends Section<infer F> ? { [K in keyof F]: F[K] extends Field<infer T> ? T : never } : never;
type Defined = { [K in keyof typeof DEFINITION]: ValueOf<(typeof DEFINITION)[K]> };
type Exactly<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Expect<T extends true> = T;
type _DefinitionMatchesSettings = Expect<Exactly<Defined, Settings>>;

/** Stricter schemas for single top-level settings (main: the cache folder must be an absolute path). */
export type SettingsSchemaOverrides = { [K in keyof Settings]?: z.ZodType<Settings[K]> };

const schemaOf = (key: string, node: Field<unknown>, overrides: SettingsSchemaOverrides): z.ZodType => (overrides as Record<string, z.ZodType | undefined>)[key] ?? node.schema;

function mapValues<T, U>(source: Record<string, T>, map: (value: T, key: string) => U): Record<string, U> {
    return Object.fromEntries(Object.entries(source).map(([key, value]) => [key, map(value, key)]));
}

function strictSection(node: Section<Record<string, Field<unknown>>>): z.ZodType {
    const object = z.object(mapValues(node.fields, (f) => f.schema));
    return node.rule ? object.refine(node.rule.check, node.rule.message) : object;
}

/** Strict schema: validates the result of an update. */
export function buildSettingsSchema(overrides: SettingsSchemaOverrides = {}): z.ZodType<Settings> {
    return z.object(mapValues(NODES, (node, key) => (isSectionNode(node) ? strictSection(node) : schemaOf(key, node, overrides)))) as unknown as z.ZodType<Settings>;
}

/**
 * Tolerant schema: every invalid or missing setting falls back to its default, one by one. A
 * group with a rule over the whole group falls back as a whole.
 */
export function buildTolerantSettingsSchema(defaults: Settings, overrides: SettingsSchemaOverrides = {}): z.ZodType<Settings> {
    const d = defaults as unknown as Record<string, unknown>;
    return z.object(
        mapValues(NODES, (node, key) => {
            if (!isSectionNode(node)) return schemaOf(key, node, overrides).catch(d[key]);
            const group = d[key] as Record<string, unknown>;
            const schema = node.rule ? strictSection(node) : z.object(mapValues(node.fields, (f, name) => f.schema.catch(group[name])));
            return schema.catch(() => ({ ...group }));
        }),
    ) as unknown as z.ZodType<Settings>;
}

type Given<K extends keyof SettingsPatch> = Exclude<SettingsPatch[K], undefined>;
type PatchShape = { [K in keyof SettingsPatch]-?: z.ZodOptional<z.ZodType<Given<K>, Given<K>>> };

/** What `settings.update` accepts: any subset of the patchable settings, nothing unknown. */
export const settingsPatchSchema = z.strictObject(
    Object.fromEntries(
        Object.entries(NODES)
            .filter(([, node]) => isSectionNode(node) || node.patchable)
            .map(([key, node]) => [key, isSectionNode(node) ? z.strictObject(mapValues(node.fields, (f) => f.schema)).partial().optional() : node.schema.optional()]),
    ),
) as unknown as z.ZodObject<PatchShape, z.core.$strict>;

export function defaultSettings(cacheDir: string): Settings {
    const values = mapValues(NODES, (node) => (isSectionNode(node) ? mapValues(node.fields, (f) => f.fallback) : node.fallback));
    return { ...(values as unknown as Settings), cacheDir };
}

const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * `current` with `patch` applied: a group is merged setting by setting, any other value replaces
 * the current one. Walks the patchable settings of the definition, so whatever the patch schema
 * accepts is merged. Used by main (the real update), the renderer (its optimistic update) and the
 * web mock.
 */
export function mergeSettingsPatch(current: Settings, patch: SettingsPatch): Settings {
    const next: Record<string, unknown> = { ...current };
    const given: Record<string, unknown> = patch;
    for (const key of Object.keys(settingsPatchSchema.shape)) {
        const value = given[key];
        if (value === undefined) continue;
        const before = next[key];
        if (!isGroup(value) || !isGroup(before)) {
            next[key] = value;
            continue;
        }
        const group = { ...before };
        for (const [name, entry] of Object.entries(value)) if (entry !== undefined) group[name] = entry;
        next[key] = group;
    }
    return next as unknown as Settings;
}
