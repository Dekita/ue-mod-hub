/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/settings/migrate.ts
* 
* Imports settings and secrets once from the previous app's electron-store files using pure functions.
* 
* One-time import from the previous app's electron-store files. Pure functions over the parsed JSON;
* the caller reads the files with `readLegacyStore` (which never writes).
* 
* electron-store used dot-notation keys, so "games.active" was stored as { games: { active } },
* "api-keys.nexus" as { "api-keys": { nexus } }.
* 
*/
import { statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import type { Settings } from '@shared/types';
import type { WindowState } from './schema';
import { isRecord } from '../base/values';

type Json = Record<string, unknown>;

function bool(value: unknown): boolean | undefined {
    return typeof value === 'boolean' ? value : undefined;
}

function nonEmptyString(value: unknown, max = 512): string | undefined {
    return typeof value === 'string' && value.trim().length > 0 && value.length <= max ? value.trim() : undefined;
}

/** Reads `a.b.c` from either a nested object or a flat dotted key. */
function dig(source: Json, path: string): unknown {
    if (Object.hasOwn(source, path)) return source[path];
    let current: unknown = source;
    for (const part of path.split('.')) {
        if (!isRecord(current)) return undefined;
        current = current[part];
    }
    return current;
}

export function isExistingAbsoluteDir(path: string): boolean {
    if (!isAbsolute(path)) return false;
    try {
        return statSync(path).isDirectory();
    } catch {
        return false;
    }
}

export interface LegacySettingsImport {
    settings: Settings;
    uuid: string | null;
    window: WindowState | null;
}

function legacyWindow(value: unknown): WindowState | null {
    if (!isRecord(value)) return null;
    const int = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null);
    const width = int(value['width']);
    const height = int(value['height']);
    if (width === null || height === null || width < 100 || height < 100) return null;
    return { x: int(value['x']), y: int(value['y']), width, height, maximized: false };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Maps the legacy "[dek.ue.appdata]" store onto new settings (starting from `defaults`). */
export function migrateLegacySettings(
    legacy: Json,
    defaults: Settings,
    isDirectory: (path: string) => boolean = isExistingAbsoluteDir,
): LegacySettingsImport {
    const s: Settings = structuredClone(defaults);

    const locale = nonEmptyString(legacy['locale'], 16);
    if (locale && locale.length >= 2) s.locale = locale;

    s.startup.launchAtLogin = bool(legacy['auto-boot']) ?? s.startup.launchAtLogin;
    s.startup.startMinimized = bool(legacy['auto-tiny']) ?? s.startup.startMinimized;
    s.startup.minimizeToTray = bool(legacy['tiny-tray']) ?? s.startup.minimizeToTray;
    s.integrations.nxmLinks = bool(legacy['nxm-links']) ?? s.integrations.nxmLinks;
    s.integrations.discordRpc = bool(legacy['allow-rpc']) ?? s.integrations.discordRpc;
    s.updates.auto = bool(legacy['do-update']) ?? s.updates.auto;
    s.devtools = bool(legacy['show-cwin']) ?? s.devtools;
    // someone coming from the previous version has already set the app up
    s.onboarded = true;

    const cache = nonEmptyString(legacy['app-cache'], 1024);
    if (cache && isAbsolute(cache) && isDirectory(cache)) s.cacheDir = cache;

    const active = nonEmptyString(dig(legacy, 'games.active'), 200);
    if (active) s.activeGameId = active;

    const uuid = nonEmptyString(legacy['uuid'], 64);
    return {
        settings: s,
        uuid: uuid && UUID.test(uuid) ? uuid.toLowerCase() : null,
        window: legacyWindow(dig(legacy, 'windows.main')),
    };
}

export interface LegacySecretsImport {
    nexusKey: string | null;
}

export function migrateLegacySecrets(appdata: Json | null): LegacySecretsImport {
    const key = appdata ? nonEmptyString(dig(appdata, 'api-keys.nexus'), 512) : undefined;
    return { nexusKey: key && key.length >= 8 ? key : null };
}
