/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/settings/schema.ts
* 
* Defines the settings.json layout, defaults and validation, free of Electron dependencies.
* 
* settings.json layout, defaults and validation. Electron-free.
* 
* File shape: { version: 1, settings: Settings, app: AppState }
* `app` holds internal fields (install uuid, window bounds, migration flags) that are never
* part of the `Settings` object handed to callers.
* 
*/
import { isAbsolute } from 'node:path';
import { z } from 'zod';
import { buildSettingsSchema, buildTolerantSettingsSchema } from '@shared/settings';
import type { SettingsSchemaOverrides } from '@shared/settings';
import type { Settings } from '@shared/types';

export { defaultSettings } from '@shared/settings';

export const SETTINGS_FILE_VERSION = 1;

/** The version a settings file says it has. One that names none (or nonsense) is read as the first layout. */
export function settingsFileVersion(record: Record<string, unknown>): number {
    const version = record['version'];
    return typeof version === 'number' && Number.isInteger(version) && version >= 1 ? version : 1;
}

/** Turns a settings file of one version into the next one's layout. */
export type SettingsFileUpgrade = (record: Record<string, unknown>) => Record<string, unknown>;

/**
 * The upgrade steps by the version they start from: `[n]` turns a version n file into version n + 1.
 * Empty while version 1 is the only layout there has been. Changing the layout means raising
 * SETTINGS_FILE_VERSION and adding the step from the version before it here.
 */
const SETTINGS_FILE_UPGRADES: Record<number, SettingsFileUpgrade> = {};

/**
 * Brings an older settings file up to `to`, one version at a time. Throws when a step is missing:
 * such a file cannot be read as the current layout (the caller treats it as unreadable and moves it aside).
 */
export function upgradeSettingsFile(
    record: Record<string, unknown>,
    from: number,
    to: number = SETTINGS_FILE_VERSION,
    upgrades: Record<number, SettingsFileUpgrade> = SETTINGS_FILE_UPGRADES,
): Record<string, unknown> {
    let current = record;
    for (let version = from; version < to; version++) {
        const upgrade = upgrades[version];
        if (!upgrade) throw new Error(`no upgrade from settings file version ${version}`);
        current = { ...upgrade(current), version: version + 1 };
    }
    return current;
}

// The settings themselves are defined once, in shared/settings.ts. Main adds what only it can
// check: the cache folder is an absolute path on this machine.
const absoluteDir = z.string().min(1).max(1024).refine((value) => isAbsolute(value), 'must be an absolute path');
const overrides: SettingsSchemaOverrides = { cacheDir: absoluteDir };

/** Strict schema: used to validate the result of an update. */
export const settingsSchema = buildSettingsSchema(overrides);

/** Tolerant schema: every invalid or missing field falls back to its default, field by field. */
export function tolerantSettingsSchema(defaults: Settings): z.ZodType<Settings> {
    return buildTolerantSettingsSchema(defaults, overrides);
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
    /** True once the plaintext Nexus key was removed from the previous version's store (or it never held one). */
    legacyKeyRemoved: boolean;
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

/** The internal state of a first launch. */
export function freshAppState(uuid: string): AppState {
    return { uuid, window: null, legacySecretsMigrated: false, legacyKeyRemoved: false };
}

export function tolerantAppStateSchema(fallbackUuid: () => string): z.ZodType<AppState> {
    const fresh = freshAppState('');
    return z.object({
        uuid: z.uuid().catch(() => fallbackUuid()),
        window: windowStateSchema.nullable().catch(fresh.window),
        legacySecretsMigrated: z.boolean().catch(fresh.legacySecretsMigrated),
        legacyKeyRemoved: z.boolean().catch(fresh.legacyKeyRemoved),
    });
}

export interface SettingsFile {
    version: number;
    settings: Settings;
    app: AppState;
}
