/**
 * settings.json layout, defaults and validation. Electron-free.
 *
 * File shape: { version: 1, settings: Settings, app: AppState }
 * `app` holds internal fields (install uuid, window bounds, migration flags) that are never
 * part of the `Settings` object handed to callers.
 */
import { isAbsolute } from 'node:path';
import { z } from 'zod';
import { DEFAULT_HEADING_FONT, DEFAULT_TEXT_FONT, TEXT_SIZES, isFontChoice } from '@shared/fonts';
import type { Settings } from '@shared/types';

export const SETTINGS_FILE_VERSION = 1;

export function defaultSettings(defaultCacheDir: string): Settings {
    return {
        locale: 'en',
        appearance: { theme: 'auto', background: 'active:1', backgroundOpacity: 0.35, textFont: DEFAULT_TEXT_FONT, headingFont: DEFAULT_HEADING_FONT, textSize: 'md' },
        startup: { launchAtLogin: false, startMinimized: false, minimizeToTray: false },
        integrations: { nxmLinks: false, discordRpc: true },
        updates: { auto: true },
        devtools: false,
        onboarded: false,
        cacheDir: defaultCacheDir,
        activeGameId: null,
    };
}

const locale = z.string().min(2).max(16);
const theme = z.string().min(1).max(64);
const background = z.string().min(1).max(64).nullable();
const opacity = z.number().min(0).max(1);
const textFont = z.string().refine((v) => isFontChoice(v, 'text'), 'not a font choice');
const headingFont = z.string().refine((v) => isFontChoice(v, 'heading'), 'not a font choice');
const textSize = z.enum(TEXT_SIZES);
const absoluteDir = z.string().min(1).max(1024).refine((value) => isAbsolute(value), 'must be an absolute path');
const gameId = z.string().min(1).max(200).nullable();

/** Strict schema: used to validate the result of an update. */
export const settingsSchema = z.object({
    locale,
    appearance: z.object({ theme, background, backgroundOpacity: opacity, textFont, headingFont, textSize }),
    startup: z.object({ launchAtLogin: z.boolean(), startMinimized: z.boolean(), minimizeToTray: z.boolean() }),
    integrations: z.object({ nxmLinks: z.boolean(), discordRpc: z.boolean() }),
    updates: z.object({ auto: z.boolean() }),
    devtools: z.boolean(),
    onboarded: z.boolean(),
    cacheDir: absoluteDir,
    activeGameId: gameId,
}) satisfies z.ZodType<Settings>;

/** Tolerant schema: every invalid or missing field falls back to its default, field by field. */
export function tolerantSettingsSchema(defaults: Settings): z.ZodType<Settings> {
    const d = defaults;
    return z.object({
        locale: locale.catch(d.locale),
        appearance: z
            .object({
                theme: theme.catch(d.appearance.theme),
                background: background.catch(d.appearance.background),
                backgroundOpacity: opacity.catch(d.appearance.backgroundOpacity),
                // Added in 0.12: older files have none of these and get today's fonts.
                textFont: textFont.catch(d.appearance.textFont),
                headingFont: headingFont.catch(d.appearance.headingFont),
                textSize: textSize.catch(d.appearance.textSize),
            })
            .catch(() => ({ ...d.appearance })),
        startup: z
            .object({
                launchAtLogin: z.boolean().catch(d.startup.launchAtLogin),
                startMinimized: z.boolean().catch(d.startup.startMinimized),
                minimizeToTray: z.boolean().catch(d.startup.minimizeToTray),
            })
            .catch(() => ({ ...d.startup })),
        integrations: z
            .object({
                nxmLinks: z.boolean().catch(d.integrations.nxmLinks),
                discordRpc: z.boolean().catch(d.integrations.discordRpc),
            })
            .catch(() => ({ ...d.integrations })),
        updates: z.object({ auto: z.boolean().catch(d.updates.auto) }).catch(() => ({ ...d.updates })),
        devtools: z.boolean().catch(d.devtools),
        onboarded: z.boolean().catch(d.onboarded),
        cacheDir: absoluteDir.catch(d.cacheDir),
        activeGameId: gameId.catch(d.activeGameId),
    });
}

export interface WindowState {
    x: number | null;
    y: number | null;
    width: number;
    height: number;
    maximized: boolean;
}

export interface AppState {
    /** Anonymous install id, sent with the user-count ping. */
    uuid: string;
    window: WindowState | null;
    /** True once legacy secrets were imported (or there was nothing to import) and persisted. */
    legacySecretsMigrated: boolean;
}

const coordinate = z.number().int().min(-100_000).max(100_000);
const size = z.number().int().min(100).max(100_000);

export const windowStateSchema = z.object({
    x: coordinate.nullable().catch(null),
    y: coordinate.nullable().catch(null),
    width: size,
    height: size,
    maximized: z.boolean().catch(false),
}) satisfies z.ZodType<WindowState>;

export function tolerantAppStateSchema(fallbackUuid: () => string): z.ZodType<AppState> {
    return z.object({
        uuid: z.uuid().catch(() => fallbackUuid()),
        window: windowStateSchema.nullable().catch(null),
        legacySecretsMigrated: z.boolean().catch(false),
    });
}

export interface SettingsFile {
    version: number;
    settings: Settings;
    app: AppState;
}
