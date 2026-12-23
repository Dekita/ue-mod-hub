/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/catalog/user-configs.ts
*
* The user's game configs: the folders in <userData>/games the catalog is loaded from. Copies the
* configs shipped with the app into it for people updating and keeps their unedited copies current,
* reads a config into the editor's draft and writes a draft back (leaving every field the editor does not know as it was),
* installs a config from an archive and lists the files an export may contain. Electron-free.
*
*/
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { AppError } from '@shared/errors';
import { THEME_COLOUR_VARS } from '@shared/theme-colours';
import type { ThemeColourVar } from '@shared/theme-colours';
import type { ArchiveEntry, GameConfigDownloads, GameConfigDraft, ModloaderKind, ModloaderSource, Platform, Variant } from '@shared/types';
import { writeFileAtomicSync } from '../../base/atomic-write';
import { CONFIG_FILE, DEFAULT_THEME_FILE } from './loader';
import { GAME_KEY_PATTERN, MAX_CONFIG_BYTES, MAX_IMAGE_BYTES, describeIssues, gameConfigSchema, isImageFileName, isPlainFileName, toInstallRules, toVariants, withoutRetiredKeys } from './schema';
import { MAX_THEME_FILE_BYTES, parseThemeFile } from './theme-file';

/**
 * Written into the user's folder once the shipped configs have been dealt with. Versions before 0.12
 * wrote a date into it; it now holds the state of `syncBuiltinConfigs` (see `ShippedState`).
 */
export const MIGRATION_MARKER = '.builtin-configs-migrated';
/**
 * The same state again, in the app's state folder. It is the one that is read: the marker sits in a
 * folder the user may empty, and the configs they deleted must stay deleted after that.
 */
export const SHIPPED_STATE_FILE = 'builtin-configs.json';
/** Keys of the configs the user made in the app (the ones they may export), in the state folder. */
const CREATED_FILE = 'game-configs.json';
/** Most files a config archive may hold. */
const MAX_ARCHIVE_FILES = 24;
export const MAX_ARCHIVE_BYTES = MAX_CONFIG_BYTES + MAX_THEME_FILE_BYTES + 12 * MAX_IMAGE_BYTES;

/** game.json, theme.css, README.md and webp/png/jpg images: the only files a config folder carries. */
export function isConfigFile(name: string): boolean {
    const lower = name.toLowerCase();
    return isPlainFileName(name) && (lower === CONFIG_FILE || lower === DEFAULT_THEME_FILE || lower === 'readme.md' || isImageFileName(name));
}

/** A game key from a name: lower-case letters, digits and "-", at most 40 characters. */
export function keyFromName(name: string): string {
    const slug = name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40)
        .replace(/-+$/, '');
    return GAME_KEY_PATTERN.test(slug) ? slug : 'game';
}

/** A key not used by any folder yet: `base`, `base-2`, `base-3`… */
export function freeKey(userRoot: string, base: string): string {
    let key = base;
    for (let n = 2; existsSync(join(userRoot, key)); n++) key = `${base.slice(0, 36)}-${n}`;
    return key;
}

function copyConfigFolder(from: string, to: string): void {
    mkdirSync(to, { recursive: true });
    for (const entry of readdirSync(from, { withFileTypes: true })) {
        if (entry.isFile() && isConfigFile(entry.name)) copyFileSync(join(from, entry.name), join(to, entry.name));
    }
}

/** Beside a config folder while it is being put in place or replaced. The catalog skips folders that start with a dot. */
const incomingFolder = (userRoot: string, key: string): string => join(userRoot, `.${key}.incoming`);
const outgoingFolder = (userRoot: string, key: string): string => join(userRoot, `.${key}.outgoing`);

/**
 * Finishes or undoes a `swapConfigFolder` that was cut short (the app closed, the power went): a folder
 * that was moved aside and never replaced is put back, and what is left of the copy is removed.
 */
function settleConfigSwap(userRoot: string, key: string): void {
    const to = join(userRoot, key);
    const outgoing = outgoingFolder(userRoot, key);
    if (existsSync(outgoing)) {
        if (existsSync(to)) rmSync(outgoing, { recursive: true, force: true });
        else renameSync(outgoing, to);
    }
    rmSync(incomingFolder(userRoot, key), { recursive: true, force: true });
}

/**
 * Settles every swap that was cut short, whatever its key: at start, so a config the user installed or
 * a copy the app was replacing is back (or gone) before the catalog is read, not only once that same
 * config is next swapped. Never throws; returns the keys that were settled.
 */
export function settleConfigSwaps(userRoot: string): string[] {
    const settled = new Set<string>();
    let names: string[];
    try {
        names = readdirSync(userRoot, { withFileTypes: true })
            .filter((entry) => entry.isDirectory())
            .map((entry) => entry.name);
    } catch {
        return [];
    }
    for (const name of names) {
        const match = /^\.([a-z0-9][a-z0-9-]{0,39})\.(?:incoming|outgoing)$/.exec(name);
        const key = match?.[1];
        if (!key || !GAME_KEY_PATTERN.test(key) || settled.has(key)) continue;
        try {
            settleConfigSwap(userRoot, key);
            settled.add(key);
        } catch {
            // A locked folder: tried again on the next start, or when that config is next swapped.
        }
    }
    return [...settled];
}

/**
 * Makes `<userRoot>/<key>` hold the config files of `from`. The folder is built beside it and swapped
 * in with two renames, so the config is never seen half copied: it is the old one, or the new one.
 * With `keepOthers`, files of other kinds already in the folder (the user's notes) are carried over.
 */
function swapConfigFolder(from: string, userRoot: string, key: string, keepOthers: boolean): void {
    settleConfigSwap(userRoot, key);
    const to = join(userRoot, key);
    const incoming = incomingFolder(userRoot, key);
    const outgoing = outgoingFolder(userRoot, key);
    try {
        if (keepOthers && existsSync(to)) {
            cpSync(to, incoming, { recursive: true });
            for (const name of configFilesOf(incoming)) rmSync(join(incoming, name), { force: true });
        }
        copyConfigFolder(from, incoming);
        if (existsSync(to)) renameSync(to, outgoing);
        try {
            renameSync(incoming, to);
        } catch (error) {
            if (existsSync(outgoing) && !existsSync(to)) renameSync(outgoing, to);
            throw error;
        }
    } catch (error) {
        rmSync(incoming, { recursive: true, force: true });
        throw error;
    }
    // The old folder is only in the way now; one that can not be deleted yet goes on the next swap or sync.
    try {
        rmSync(outgoing, { recursive: true, force: true });
    } catch {
        // locked: removed by settleConfigSwap later
    }
}

interface ShippedState {
    version: 2;
    /** False for someone who started with no games (a fresh install): shipped configs are never copied to them. */
    deliver: boolean;
    /** Names, sizes and times of the shipped files (and the text files' content) when last looked at: nothing more is read while it is the same. */
    fingerprint: string;
    /**
     * Every shipped config seen so far: the hash of the shipped content last put into (or found in) the
     * user's folder, or null for one that is the user's own business (edited, deleted, their own folder
     * of that name, or never copied). Only a config with a hash is ever replaced.
     */
    configs: Record<string, string | null>;
}

export interface BuiltinSync {
    /** Configs copied into the user's folder for the first time. */
    copied: string[];
    /** Unedited copies replaced by the version shipped with this app. */
    updated: string[];
    /** Copies that differ from what was shipped, so they were left as they are. */
    kept: string[];
    /** Configs that could not be copied or replaced (tried again on the next start). */
    failed: string[];
}

function shippedKeys(builtinRoot: string): string[] {
    if (!existsSync(builtinRoot)) return [];
    return readdirSync(builtinRoot, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && GAME_KEY_PATTERN.test(entry.name) && existsSync(join(builtinRoot, entry.name, CONFIG_FILE)))
        .map((entry) => entry.name)
        .sort();
}

const configFilesOf = (folder: string): string[] =>
    readdirSync(folder, { withFileTypes: true })
        .filter((entry) => entry.isFile() && isConfigFile(entry.name))
        .map((entry) => entry.name)
        .sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1));

/** A hash of a config folder's files (lower-cased names and contents); other files in it do not count. */
export function configFolderHash(folder: string): string {
    const hash = createHash('sha256');
    for (const name of configFilesOf(folder)) {
        const content = readFileSync(join(folder, name));
        hash.update(`${name.toLowerCase()}\n${content.length}\n`).update(content);
    }
    return hash.digest('hex');
}

function shippedFingerprint(builtinRoot: string, keys: readonly string[]): string {
    const hash = createHash('sha256');
    for (const key of keys) {
        for (const name of configFilesOf(join(builtinRoot, key))) {
            const file = join(builtinRoot, key, name);
            const stat = statSync(file);
            hash.update(`${key}/${name.toLowerCase()}|${stat.size}|${Math.trunc(stat.mtimeMs)}\n`);
            // The text files are small and are what a fix usually changes: their content counts too.
            if (!isImageFileName(name)) hash.update(readFileSync(file));
        }
    }
    return hash.digest('hex');
}

/** The state in a marker file; 'legacy' for the date older versions wrote, null when there is no such file. */
function readShippedState(marker: string): ShippedState | 'legacy' | null {
    if (!existsSync(marker)) return null;
    try {
        const json: unknown = JSON.parse(readFileSync(marker, 'utf8'));
        if (typeof json !== 'object' || json === null || (json as { version?: unknown }).version !== 2) return 'legacy';
        const raw = json as { deliver?: unknown; fingerprint?: unknown; configs?: unknown };
        const configs: Record<string, string | null> = {};
        if (typeof raw.configs === 'object' && raw.configs !== null) {
            for (const [key, value] of Object.entries(raw.configs)) {
                if (GAME_KEY_PATTERN.test(key)) configs[key] = typeof value === 'string' && /^[0-9a-f]{64}$/.test(value) ? value : null;
            }
        }
        return { version: 2, deliver: raw.deliver === true, fingerprint: typeof raw.fingerprint === 'string' ? raw.fingerprint : '', configs };
    } catch {
        return 'legacy';
    }
}

/**
 * Keeps the user's copies of the configs shipped with the app (<resources>/games) up to date.
 *
 *  - First run: someone updating from a version that had built-in games gets the shipped configs of
 *    the games they manage (`managed`, all of them when null) copied, so those games keep working; the
 *    others are never copied. A fresh install starts with no games and never gets any.
 *  - Later runs, when the shipped files changed (an app update): a copy the user has not touched is
 *    replaced by the new shipped version, and a config shipped for the first time is copied only when
 *    its game is managed. A copy
 *    the user edited, a config they deleted and a folder of their own with a shipped config's name are
 *    never touched.
 *  - A marker written by an older version (no hashes): a copy identical to this version's shipped
 *    config is taken as unedited and tracked from now on. One that differs may be the user's edit or
 *    an older shipped version, which can not be told apart, so it is left alone for good.
 *
 * The state is kept in `stateFile` (in the app's state folder) and, as before, in the marker in the
 * user's folder. With a state file, emptying the games folder (marker and all) is not a first run:
 * the configs deleted that way stay deleted. A config is copied or replaced by swapping whole folders,
 * and a swap that was cut short is settled first, so a sync that is interrupted leaves each config as
 * it was or as shipped, never half replaced, and is done again on the next start.
 *
 * Never throws.
 */
export function syncBuiltinConfigs(builtinRoot: string, userRoot: string, isUpdate: boolean, stateFile?: string, managed?: ReadonlySet<string> | null): BuiltinSync {
    const result: BuiltinSync = { copied: [], updated: [], kept: [], failed: [] };
    const marker = join(userRoot, MIGRATION_MARKER);
    try {
        mkdirSync(userRoot, { recursive: true });
        // Before anything else, and also when nothing shipped has changed: a swap of any config (one the user installed too) that was cut short.
        settleConfigSwaps(userRoot);
        const keys = shippedKeys(builtinRoot);
        const fingerprint = shippedFingerprint(builtinRoot, keys);
        // The state folder's copy first: the marker is only what is left for a state folder that has none yet.
        const own = stateFile ? readShippedState(stateFile) : null;
        const stored = own !== null && own !== 'legacy' ? own : readShippedState(marker);
        if (stored !== null && stored !== 'legacy' && stored.fingerprint === fingerprint) {
            if (stateFile && own !== stored) writeShippedState(stateFile, stored);
            return result;
        }

        const state: ShippedState = stored === null || stored === 'legacy' ? { version: 2, deliver: stored === null && isUpdate, fingerprint, configs: {} } : { ...stored, fingerprint, configs: { ...stored.configs } };
        for (const key of keys) {
            const from = join(builtinRoot, key);
            const to = join(userRoot, key);
            try {
                settleConfigSwap(userRoot, key);
                if (stored === 'legacy') {
                    const same = existsSync(to) && configFolderHash(to) === configFolderHash(from);
                    state.configs[key] = same ? configFolderHash(from) : null;
                    if (same) state.deliver = true;
                    else if (existsSync(to)) result.kept.push(key);
                    continue;
                }
                const tracked = state.configs[key];
                if (tracked === undefined) {
                    // Shipped for the first time (or the first run).
                    state.configs[key] = null;
                    if (!state.deliver) continue;
                    if (existsSync(to)) {
                        // Their own folder of that name, unless it is the copy of a sync that was cut short before it was written down.
                        if (configFolderHash(to) === configFolderHash(from)) state.configs[key] = configFolderHash(from);
                        continue;
                    }
                    // Only for a game the user manages: the others would be files they never use.
                    if (managed && !managed.has(key)) continue;
                    swapConfigFolder(from, userRoot, key, false);
                    state.configs[key] = configFolderHash(from);
                    result.copied.push(key);
                    continue;
                }
                if (tracked === null) continue;
                if (!existsSync(to)) {
                    // Deleted by the user: not brought back.
                    state.configs[key] = null;
                    continue;
                }
                const shipped = configFolderHash(from);
                if (shipped === tracked) continue;
                const current = configFolderHash(to);
                if (current === shipped) {
                    state.configs[key] = shipped;
                } else if (current === tracked) {
                    swapConfigFolder(from, userRoot, key, true);
                    state.configs[key] = shipped;
                    result.updated.push(key);
                } else {
                    state.configs[key] = null;
                    result.kept.push(key);
                }
            } catch {
                // A locked file or similar: this config is looked at again on the next start.
                result.failed.push(key);
                state.fingerprint = '';
            }
        }
        if (stateFile) writeShippedState(stateFile, state);
        writeShippedState(marker, state);
    } catch {
        // Read-only profile or similar: tried again on the next start.
    }
    return result;
}

/** Written whole or not at all: a state cut off halfway would read as an older version's marker. */
function writeShippedState(file: string, state: ShippedState): void {
    writeFileAtomicSync(file, `${JSON.stringify(state, null, 4)}\n`);
}

// ───────────────────────────── configs the user made ─────────────────────────────

/** The keys last read from or written to each state folder: the games list asks for them once per game. */
const createdKeysCache = new Map<string, ReadonlySet<string>>();

/** The keys of the configs the user made (a copy the caller may change). Read from disk once, then remembered. */
export function readCreatedKeys(stateDir: string): Set<string> {
    let keys = createdKeysCache.get(stateDir);
    if (!keys) {
        try {
            const json = JSON.parse(readFileSync(join(stateDir, CREATED_FILE), 'utf8')) as { created?: unknown };
            keys = new Set(Array.isArray(json.created) ? json.created.filter((k): k is string => typeof k === 'string' && GAME_KEY_PATTERN.test(k)) : []);
        } catch {
            keys = new Set();
        }
        createdKeysCache.set(stateDir, keys);
    }
    return new Set(keys);
}

/** Makes the next `readCreatedKeys` read the file again (the configs are being reloaded). */
export function forgetCreatedKeys(stateDir: string): void {
    createdKeysCache.delete(stateDir);
}

export function writeCreatedKeys(stateDir: string, keys: ReadonlySet<string>): void {
    // Forgotten first, so a failed write is read back from the file rather than remembered.
    createdKeysCache.delete(stateDir);
    // Whole or not at all: a list cut off halfway would read as "the user made no configs".
    writeFileAtomicSync(join(stateDir, CREATED_FILE), `${JSON.stringify({ version: 1, created: [...keys].sort() }, null, 4)}\n`);
    createdKeysCache.set(stateDir, new Set(keys));
}

// ───────────────────────────── draft ⇄ game.json ─────────────────────────────

/** UE4SS for a game nobody has written a config for: the stable release most games use. */
const DEFAULT_UE4SS = { source: { type: 'github', repo: 'UE4SS-RE/RE-UE4SS', tag: 'v3.0.1', asset: '^UE4SS_v3\\.0\\.1\\.zip$' } };
/** DNA:UE's release. */
const DEFAULT_DNA = { sources: [{ type: 'github', repo: 'dekita/dna-ue', asset: '^DNA-.*\\.zip$' }] };

/** Colours a new theme starts from (a dark navy theme). */
export const DEFAULT_COLOURS: Record<ThemeColourVar, string> = {
    '--dek-body-color': '#050a1e',
    '--dek-text-color': '#b3b6d1',
    '--dek-modal-body-color': '#0e1433',
    '--dek-modal-text-color': '#999cc2',
    '--dek-modal-border-color': '#1c2047',
    '--dek-card-body-color': '#131a40',
    '--dek-info-normal': '#464f7c',
    '--dek-primary-normal': '#2d3572',
    '--dek-primary-light': '#5a64a3',
    '--dek-success-normal': '#552a3c',
    '--dek-success-darker': '#3d1c29',
    '--dek-warning-normal': '#d0a35a',
};

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const objectAt = (parent: Json, key: string): Json => {
    const value = parent[key];
    if (isObject(value)) return value;
    const fresh: Json = {};
    parent[key] = fresh;
    return fresh;
};

/** #rgb / #rrggbb / #rrggbbaa as #rrggbb, or null (colour pickers only take #rrggbb). */
function toHex6(value: string | undefined): string | null {
    if (!value) return null;
    const hex = value.trim().toLowerCase();
    if (/^#[0-9a-f]{6}([0-9a-f]{2})?$/.test(hex)) return hex.slice(0, 7);
    if (/^#[0-9a-f]{3,4}$/.test(hex)) return `#${[...hex.slice(1, 4)].map((c) => c + c).join('')}`;
    return null;
}

export function readConfigJson(folder: string): Json {
    const file = join(folder, CONFIG_FILE);
    if (statSync(file).size > MAX_CONFIG_BYTES) throw new AppError('INVALID_ARGS', `${CONFIG_FILE} is too large`);
    const json: unknown = JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, ''));
    if (!isObject(json)) throw new AppError('INVALID_ARGS', `${CONFIG_FILE} is not a JSON object`);
    return json;
}

function readColours(folder: string): Record<ThemeColourVar, string> | null {
    const file = join(folder, DEFAULT_THEME_FILE);
    if (!existsSync(file)) return null;
    const { vars } = parseThemeFile(readFileSync(file, 'utf8'));
    const colours = { ...DEFAULT_COLOURS };
    for (const name of THEME_COLOUR_VARS) colours[name] = toHex6(vars[name]) ?? DEFAULT_COLOURS[name];
    return colours;
}

/** The editor's view of a config folder: its first variant (game first) and that variant's first platform. */
export function draftFromFolder(folder: string): GameConfigDraft {
    const raw = readConfigJson(folder);
    const variants = isObject(raw['variants']) ? raw['variants'] : {};
    const variant = (['game', 'demo', 'server'] as const).find((v) => isObject(variants[v])) ?? 'game';
    const variantJson = isObject(variants[variant]) ? variants[variant] : {};
    const platforms = isObject(variantJson['platforms']) ? variantJson['platforms'] : {};
    const platform = (['steam', 'epic', 'xbox'] as const).find((p) => isObject(platforms[p])) ?? 'steam';
    const target = isObject(platforms[platform]) ? platforms[platform] : {};
    const loaders = isObject(variantJson['modloaders']) ? variantJson['modloaders'] : {};
    const on = (kind: string): boolean => isObject(loaders[kind]) && loaders[kind]['enabled'] !== false;
    const text = (value: unknown): string => (typeof value === 'string' ? value : '');
    return {
        name: text(raw['name']),
        description: text(raw['description']),
        nexusSlug: text(raw['nexusSlug']),
        variant,
        platform,
        projectRoot: text(target['projectRoot']),
        exe: text(target['exe']),
        steamAppId: text(target['appId']),
        launchViaSteam: target['launchViaStore'] === true,
        loaders: { ue4ss: on('ue4ss'), dna: on('dna') },
        colours: readColours(folder),
    };
}

/**
 * `raw` (a parsed game.json, or {} for a new one) with the draft written over it. Only the fields the
 * editor shows change: other variants, platforms, loader sources, patches, parts and install rules stay.
 * A loader switched off keeps its entry with `"enabled": false`; switched on, an existing entry is used.
 */
export function applyDraft(raw: Json, draft: GameConfigDraft): Json {
    const out = structuredClone(raw);
    out['name'] = draft.name.trim();
    if (draft.description.trim()) out['description'] = draft.description.trim();
    else delete out['description'];
    if (draft.nexusSlug.trim()) out['nexusSlug'] = draft.nexusSlug.trim().toLowerCase();
    else delete out['nexusSlug'];

    const variant = objectAt(objectAt(out, 'variants'), draft.variant);
    const target = objectAt(objectAt(variant, 'platforms'), draft.platform);
    target['projectRoot'] = draft.projectRoot.trim();
    target['exe'] = draft.exe.trim().replace(/\.exe$/i, '');
    const appId = draft.steamAppId.trim();
    if (appId) target['appId'] = appId;
    else delete target['appId'];
    if (appId && draft.launchViaSteam && draft.platform === 'steam') target['launchViaStore'] = true;
    else delete target['launchViaStore'];

    const existing = isObject(variant['modloaders']) ? variant['modloaders'] : null;
    const loaders: Json = existing ?? {};
    for (const [kind, defaults] of [
        ['ue4ss', DEFAULT_UE4SS],
        ['dna', DEFAULT_DNA],
    ] as const) {
        const wanted = draft.loaders[kind];
        const entry = loaders[kind];
        if (isObject(entry)) {
            if (wanted) delete entry['enabled'];
            else entry['enabled'] = false;
        } else if (wanted) {
            loaders[kind] = structuredClone(defaults);
        }
    }
    if (Object.keys(loaders).length > 0) variant['modloaders'] = loaders;
    return out;
}

/** Throws INVALID_ARGS naming the first problems when `json` is not a valid game.json. */
export function assertValidConfig(json: unknown): void {
    const parsed = gameConfigSchema.safeParse(withoutRetiredKeys(json));
    if (!parsed.success) throw new AppError('INVALID_ARGS', `The game config is not valid: ${describeIssues(parsed.error).slice(0, 3).join('; ')}`);
}

/**
 * Reads the folder's theme.css the way the catalog will at every start, before the config is installed:
 * throws INVALID_ARGS for one larger than the app reads. A theme that can not be read here would
 * otherwise only show once it is in the user's folder.
 */
export function assertReadableTheme(folder: string): void {
    const name = readdirSync(folder).find((entry) => entry.toLowerCase() === DEFAULT_THEME_FILE);
    if (!name) return;
    const file = join(folder, name);
    if (statSync(file).size > MAX_THEME_FILE_BYTES) throw new AppError('INVALID_ARGS', `The config's ${DEFAULT_THEME_FILE} is larger than ${MAX_THEME_FILE_BYTES / 1024} KB, so it is not a theme the app can use.`);
    parseThemeFile(readFileSync(file, 'utf8'));
}

/**
 * Text from a config someone else wrote, made safe to show on one line: control characters (line breaks
 * and tabs too) become spaces, and the characters that reorder or hide text (bidi marks, overrides and
 * isolates, zero-width characters) are dropped.
 */
export function plainLine(text: string): string {
    return text
        .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '')
        .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ')
        .trim();
}

/** Hosts where the first two folders of a link name whose files they are: anyone can put a file there. */
const SHARED_HOSTS = new Set(['github.com', 'raw.githubusercontent.com']);
const MAX_LINK_TEXT = 200;

/**
 * Where a link leads, on one line. Never the host alone: "github.com" or "raw.githubusercontent.com"
 * reads as a known place, yet the file is whoever's repository it is in. For those hosts the owner and
 * repository are named ("raw.githubusercontent.com/owner/repo"); any other link is shown whole.
 */
export function linkOrigin(url: string): string {
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return plainLine(url).slice(0, MAX_LINK_TEXT);
    }
    const host = parsed.host.toLowerCase();
    const folders = parsed.pathname.split('/').filter(Boolean);
    if (SHARED_HOSTS.has(host) && folders.length >= 2) return plainLine(`${host}/${folders[0]}/${folders[1]}`);
    const whole = plainLine(`${host}${parsed.pathname}${parsed.search}`);
    return whole.length > MAX_LINK_TEXT ? `${whole.slice(0, MAX_LINK_TEXT - 1)}…` : whole;
}

/**
 * What a config (a parsed game.json) makes the app download, overwrite, set and start, across all its
 * editions: every loader and part source, every patch with where its file comes from, every loader
 * setting it overrides with the value it writes, the program each edition starts, and the game folders
 * its own install rules send mod files to. Shown to the user before a shared config is installed.
 */
export function configDownloads(json: unknown): GameConfigDownloads {
    const out: GameConfigDownloads = { sources: [], patches: [], settings: [] };
    const parsed = gameConfigSchema.safeParse(withoutRetiredKeys(json));
    if (!parsed.success) return out;
    const seen = new Set<string>();
    const once = (id: string): boolean => (seen.has(id) ? false : (seen.add(id), true));
    const addSource = (loader: ModloaderKind, source: ModloaderSource): void => {
        const from = source.type === 'github' ? `github.com/${source.repo}` : source.type === 'nexus' ? `nexusmods.com/${source.game}/mods/${source.modId}` : linkOrigin(source.url);
        const checked = source.type === 'url' && source.sha256 !== undefined;
        if (once(`source ${loader} ${source.type} ${from} ${checked}`)) out.sources.push({ loader, from, direct: source.type === 'url', checked });
    };
    for (const variant of Object.values(toVariants(parsed.data))) {
        for (const target of Object.values(variant.platforms)) {
            const launch = {
                exe: plainLine(`${target.exe}.exe`),
                storeAppId: target.launchViaStore && target.appId ? target.appId : null,
                pathPattern: target.pathPattern ? plainLine(target.pathPattern) : null,
            };
            if (once(`launch ${launch.exe.toLowerCase()} ${launch.storeAppId} ${launch.pathPattern}`)) (out.launches ??= []).push(launch);
        }
        for (const spec of [...variant.modloaders, ...(variant.hiddenModloaders ?? [])]) {
            for (const source of spec.sources) addSource(spec.kind, source);
            for (const part of spec.parts ?? []) for (const source of part.sources) addSource(spec.kind, source);
            for (const [path, url] of Object.entries(spec.patches)) {
                const patch = { path: plainLine(path.split('\\').join('/')), from: linkOrigin(url), checked: spec.patchHashes?.[path] !== undefined };
                if (once(`patch ${patch.path.toLowerCase()} ${patch.from} ${patch.checked}`)) out.patches.push(patch);
            }
            for (const [key, raw] of Object.entries(spec.settings)) {
                const setting = { loader: spec.kind, key: plainLine(key), value: plainLine(String(raw)) };
                if (once(`setting ${setting.loader} ${setting.key.toLowerCase()} ${setting.value}`)) out.settings.push(setting);
            }
        }
    }
    const install = toInstallRules(parsed.data);
    const targets = [...Object.values(install?.roots ?? {}), ...(install?.units ?? []).map((rule) => rule.to), ...(install?.files ?? []).map((rule) => rule.to)];
    if (targets.length > 0) out.installTargets = [...new Set<string>(targets)].sort();
    return out;
}

/** Writes theme.css from the draft's colours, keeping any other `--dek-*` lines; null removes the file. */
export function writeColours(folder: string, colours: Record<ThemeColourVar, string> | null): void {
    const file = join(folder, DEFAULT_THEME_FILE);
    if (!colours) {
        rmSync(file, { force: true });
        return;
    }
    let text = existsSync(file) ? readFileSync(file, 'utf8') : ':root {\n}\n';
    for (const name of THEME_COLOUR_VARS) {
        const value = colours[name];
        if (!/^#[0-9a-f]{6}$/i.test(value)) throw new AppError('INVALID_ARGS', `${name} must be a #rrggbb colour`);
        const line = new RegExp(`(${name.replace(/-/g, '\\-')}\\s*:\\s*)[^;{}]*`, 'i');
        if (line.test(text)) text = text.replace(line, `$1${value}`);
        else text = text.replace(/\}\s*$/, `\t${name}: ${value};\n}\n`);
    }
    writeFileAtomicSync(file, text);
}

/** Writes a draft into `<userRoot>/<key>` (creating it), validated first. */
export function saveDraft(userRoot: string, key: string, draft: GameConfigDraft): void {
    if (!GAME_KEY_PATTERN.test(key)) throw new AppError('INVALID_ARGS', 'Invalid game key');
    const folder = join(userRoot, key);
    const raw = existsSync(join(folder, CONFIG_FILE)) ? readConfigJson(folder) : {};
    const json = applyDraft(raw, draft);
    assertValidConfig(json);
    mkdirSync(folder, { recursive: true });
    // Each file whole or not at all: a game.json cut off halfway is a game that no longer loads.
    writeFileAtomicSync(join(folder, CONFIG_FILE), `${JSON.stringify(json, null, 4)}\n`);
    writeColours(folder, draft.colours);
}

/** A starting draft for a game folder the app found an Unreal layout in. */
export function newDraft(path: string, layout: { platform: Platform; projectRoot: string; exe: string }, variant: Variant = 'game'): GameConfigDraft {
    return {
        name: basename(path),
        description: '',
        nexusSlug: '',
        variant,
        platform: layout.platform,
        projectRoot: layout.projectRoot,
        exe: layout.exe.replace(/\.exe$/i, ''),
        steamAppId: '',
        launchViaSteam: false,
        loaders: { ue4ss: true, dna: false },
        colours: null,
    };
}

// ───────────────────────────── art ─────────────────────────────

/** Puts a picked image in the config folder: as card.<ext> (replacing any card), or as the next bg<n>.<ext>. */
export function addImage(folder: string, sourcePath: string, kind: 'card' | 'background'): string {
    const ext = sourcePath.toLowerCase().split('.').pop() ?? '';
    if (!['webp', 'png', 'jpg', 'jpeg'].includes(ext)) throw new AppError('INVALID_ARGS', 'Pick a webp, png or jpg picture');
    if (statSync(sourcePath).size > MAX_IMAGE_BYTES) throw new AppError('INVALID_ARGS', `Pictures can be at most ${MAX_IMAGE_BYTES / 1024 / 1024} MB`);
    const files = readdirSync(folder);
    let name: string;
    if (kind === 'card') {
        for (const file of files) if (/^card\.(webp|png|jpe?g)$/i.test(file)) rmSync(join(folder, file), { force: true });
        name = `card.${ext}`;
    } else {
        const taken = new Set(files.map((f) => f.toLowerCase().replace(/\.[^.]+$/, '')));
        let n = 1;
        while (taken.has(`bg${n}`)) n++;
        name = `bg${n}.${ext}`;
    }
    copyFileSync(sourcePath, join(folder, name));
    return name;
}

export function removeImage(folder: string, fileName: string): void {
    if (!isImageFileName(fileName) || !/^(card|bg[^.]*)\./i.test(fileName)) throw new AppError('INVALID_ARGS', 'Not a picture of this game');
    rmSync(join(folder, fileName), { force: true });
}

/** The files an export of the folder contains. */
export function exportableFiles(folder: string): string[] {
    return readdirSync(folder, { withFileTypes: true })
        .filter((e) => e.isFile() && isConfigFile(e.name) && e.name.toLowerCase() !== 'readme.md')
        .map((e) => e.name);
}

// ───────────────────────────── archives ─────────────────────────────

export interface ConfigArchiveReader {
    list(archivePath: string): Promise<ArchiveEntry[]>;
    extract(archivePath: string, destDir: string): Promise<void>;
}

/** Where the config sits in an archive: at the top, or inside one folder. */
export function configPrefix(entries: readonly ArchiveEntry[]): string | null {
    const files = entries.filter((e) => !e.isDirectory);
    const top = files.find((e) => e.path.toLowerCase() === CONFIG_FILE);
    if (top) return '';
    const nested = files.filter((e) => /^[^/]+\/game\.json$/i.test(e.path));
    return nested.length === 1 ? nested[0]!.path.slice(0, nested[0]!.path.indexOf('/') + 1) : null;
}

export interface ExtractedConfig {
    /** The folder holding just the config's files (inside `staging`). */
    dir: string;
    /** Temp folder the archive was unpacked into; the caller removes it. */
    staging: string;
    key: string;
    name: string;
    json: Json;
}

/**
 * Checks and unpacks a config archive into a temp folder: a game.json at its top or inside one folder,
 * and nothing but config files (game.json, theme.css, README.md, images) beside it.
 * The key is the folder's name when it is a valid key, otherwise made from the game's name.
 */
export async function extractConfigArchive(reader: ConfigArchiveReader, archivePath: string, tempRoot: string): Promise<ExtractedConfig> {
    const entries = await reader.list(archivePath);
    const prefix = configPrefix(entries);
    if (prefix === null) throw new AppError('INVALID_ARGS', 'This archive has no game.json, so it is not a game config.');
    const files = entries.filter((e) => !e.isDirectory);
    const inside = files.filter((e) => e.path.startsWith(prefix));
    const outside = files.filter((e) => !e.path.startsWith(prefix));
    const names = inside.map((e) => e.path.slice(prefix.length));
    if (outside.length > 0 || names.some((name) => name.includes('/') || !isConfigFile(name))) {
        throw new AppError('INVALID_ARGS', 'A game config archive may only hold game.json, theme.css, README.md and webp/png/jpg pictures, in one folder.');
    }
    if (inside.length > MAX_ARCHIVE_FILES || inside.reduce((sum, e) => sum + e.sizeBytes, 0) > MAX_ARCHIVE_BYTES) {
        throw new AppError('INVALID_ARGS', 'This archive is too big to be a game config.');
    }
    mkdirSync(tempRoot, { recursive: true });
    const staging = await mkdtemp(join(tempRoot, 'config-'));
    try {
        await reader.extract(archivePath, staging);
        const dir = prefix ? join(staging, prefix.slice(0, -1)) : staging;
        const json = readConfigJson(dir);
        assertValidConfig(json);
        assertReadableTheme(dir);
        const folderName = prefix.slice(0, -1);
        // Shown in the prompt before anything is installed: never with characters that hide or reorder it.
        const name = plainLine(typeof json['name'] === 'string' ? json['name'] : '') || folderName || 'game';
        const key = GAME_KEY_PATTERN.test(folderName) ? folderName : keyFromName(name);
        // Keep only the config files (the listing was checked; this also drops anything 7-Zip added).
        for (const entry of await readdir(dir, { withFileTypes: true })) {
            if (!entry.isFile() || !isConfigFile(entry.name)) await rm(join(dir, entry.name), { recursive: true, force: true });
        }
        return { dir, staging, key, name, json };
    } catch (error) {
        await rm(staging, { recursive: true, force: true }).catch(() => undefined);
        throw error;
    }
}

/**
 * The name of the config installed as `<userRoot>/<key>`, which an archive with that key replaces
 * (the key itself when its game.json can not be read), or null when there is none.
 */
export function installedConfigName(userRoot: string, key: string): string | null {
    const folder = join(userRoot, key);
    if (!existsSync(folder)) return null;
    try {
        const name = readConfigJson(folder)['name'];
        return (typeof name === 'string' ? plainLine(name) : '') || key;
    } catch {
        return key;
    }
}

/** Replaces `<userRoot>/<key>` with the extracted config's files: all of them, or (when it fails) none. */
export function installExtractedConfig(extracted: ExtractedConfig, userRoot: string): void {
    mkdirSync(userRoot, { recursive: true });
    swapConfigFolder(extracted.dir, userRoot, extracted.key, false);
}
