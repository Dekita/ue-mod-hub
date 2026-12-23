/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/settings/store.test.ts
* 
* Tests for the settings store, atomic file writing and legacy settings migration.
* 
*/
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mergeSettingsPatch, settingsPatchSchema } from '@shared/settings';
import type { Settings, SettingsPatch } from '@shared/types';
import { nullLogger } from '../base/logger';
import { readLegacyStore } from './legacy-store';
import { writeFileAtomicSync as writeFileAtomic } from '../base/atomic-write';
import { migrateLegacySecrets, migrateLegacySettings } from './migrate';
import { defaultSettings, settingsFileVersion, upgradeSettingsFile } from './schema';
import { SettingsStore } from './store';

let root: string;
let stateDir: string;
let cacheDefault: string;

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'umh-settings-'));
    stateDir = join(root, 'state');
    cacheDefault = join(root, 'ModHubCache');
    mkdirSync(stateDir, { recursive: true });
});
afterEach(() => {
    rmSync(root, { recursive: true, force: true });
});

const open = (extra: Partial<ConstructorParameters<typeof SettingsStore>[0]> = {}): SettingsStore =>
    new SettingsStore({ stateDir, defaultCacheDir: cacheDefault, logger: nullLogger, ...extra });

const readFile = (): Record<string, unknown> => JSON.parse(readFileSync(join(stateDir, 'settings.json'), 'utf8')) as Record<string, unknown>;

describe('SettingsStore', () => {
    it('starts from defaults and writes settings.json', () => {
        const store = open();
        expect(store.get()).toEqual(defaultSettings(cacheDefault));
        expect(store.get()).toMatchObject({
            locale: 'en',
            appearance: { theme: 'auto', background: 'active:1', backgroundOpacity: 0.35, textFont: 'lexend', headingFont: 'same', textSize: 'md' },
            startup: { launchAtLogin: false, startMinimized: false, minimizeToTray: false },
            integrations: { nxmLinks: false, discordRpc: true, userCount: false },
            updates: { auto: true, checkGames: false },
            network: { proxy: 'system', proxyUrl: '' },
            installs: { skipManaged: true },
            devtools: false,
            onboarded: false,
            cacheDir: cacheDefault,
            activeGameId: null,
        });
        const file = readFile();
        expect(file['settings']).toEqual(store.get());
        expect(store.uuid).toMatch(/^[0-9a-f-]{36}$/);
    });

    it('never exposes internal fields through get()', () => {
        const store = open();
        store.setWindowState({ x: 1, y: 2, width: 1000, height: 700, maximized: true });
        const keys = Object.keys(store.get()).sort();
        expect(keys).toEqual(['activeGameId', 'appearance', 'cacheDir', 'devtools', 'installs', 'integrations', 'locale', 'network', 'onboarded', 'startup', 'updates']);
        expect(readFile()['app']).toMatchObject({ window: { x: 1, y: 2, width: 1000, height: 700, maximized: true } });
    });

    it('keeps uuid and values across reloads', () => {
        const first = open();
        first.update({ locale: 'de' });
        const second = open();
        expect(second.uuid).toBe(first.uuid);
        expect(second.get().locale).toBe('de');
    });

    it('keeps a copy of a file written by a newer version before saving over it in its own layout', () => {
        const newer = { version: 7, settings: { locale: 'de', somethingNew: { a: 1 } }, app: { uuid: '6f1c2a54-0b1e-4c57-9d0a-3c1a2b3c4d5e', futureFlag: true } };
        const text = JSON.stringify(newer, null, 4);
        writeFileSync(join(stateDir, 'settings.json'), text);
        const warn = vi.fn();
        const store = open({ logger: { ...nullLogger, warn } });
        // what this version understands is read
        expect(store.get().locale).toBe('de');
        expect(store.uuid).toBe('6f1c2a54-0b1e-4c57-9d0a-3c1a2b3c4d5e');
        // the file is now this version's; the newer one is whole, next to it
        expect(readFile()['version']).toBe(1);
        expect(readFile()['settings']).not.toHaveProperty('somethingNew');
        expect(readFileSync(join(stateDir, 'settings.json.v7'), 'utf8')).toBe(text);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('newer version'));
        // nothing is moved aside as corrupt, and the next start has nothing left to keep
        store.update({ locale: 'fr' });
        open();
        expect(readdirSync(stateDir).sort()).toEqual(['settings.json', 'settings.json.v7']);
        expect(readFileSync(join(stateDir, 'settings.json.v7'), 'utf8')).toBe(text);
    });

    it('reads a file that names no version (or nonsense) as the first layout and writes the version in', () => {
        expect(settingsFileVersion({})).toBe(1);
        expect(settingsFileVersion({ version: '3' })).toBe(1);
        expect(settingsFileVersion({ version: 0 })).toBe(1);
        expect(settingsFileVersion({ version: 2.5 })).toBe(1);
        expect(settingsFileVersion({ version: 4 })).toBe(4);
        writeFileSync(join(stateDir, 'settings.json'), JSON.stringify({ settings: { locale: 'ja' } }));
        expect(open().get().locale).toBe('ja');
        expect(readFile()['version']).toBe(1);
        expect(readdirSync(stateDir)).toEqual(['settings.json']);
    });

    it('brings an older file up one version at a time, and refuses one it has no step for', () => {
        const upgrades = {
            1: (file: Record<string, unknown>) => ({ ...file, renamed: file['old'], old: undefined }),
            2: (file: Record<string, unknown>) => ({ ...file, added: true }),
        };
        expect(upgradeSettingsFile({ version: 1, old: 'x' }, 1, 3, upgrades)).toEqual({ version: 3, renamed: 'x', old: undefined, added: true });
        expect(upgradeSettingsFile({ version: 2, renamed: 'y' }, 2, 3, upgrades)).toEqual({ version: 3, renamed: 'y', added: true });
        const current = { version: 3, renamed: 'z' };
        expect(upgradeSettingsFile(current, 3, 3, upgrades)).toBe(current);
        expect(() => upgradeSettingsFile({ version: 1 }, 1, 3, { 2: upgrades[2] })).toThrow(/no upgrade from settings file version 1/);
    });

    it('moves a file of the wrong shape aside and starts from defaults, like an unparsable one', () => {
        for (const content of ['{"version":1,"settings":5}', '{"version":1,"settings":{},"app":"nope"}', '{"settings":[1]}', '[1,2]', '{broken']) {
            for (const name of readdirSync(stateDir)) rmSync(join(stateDir, name), { recursive: true, force: true });
            writeFileSync(join(stateDir, 'settings.json'), content);
            const store = open();
            expect(store.get()).toEqual(defaultSettings(cacheDefault));
            const aside = readdirSync(stateDir).filter((name) => name.startsWith('settings.json.corrupt-'));
            expect(aside).toHaveLength(1);
            expect(readFileSync(join(stateDir, aside[0]!), 'utf8')).toBe(content);
            expect(readFile()['settings']).toEqual(store.get());
        }
    });

    it('falls back to defaults field by field for invalid or missing values', () => {
        writeFileSync(
            join(stateDir, 'settings.json'),
            JSON.stringify({
                version: 1,
                settings: {
                    locale: 5,
                    appearance: { theme: 'dark', backgroundOpacity: 7 },
                    startup: 'nope',
                    integrations: { nxmLinks: true },
                    cacheDir: 'relative/path',
                    activeGameId: 'palworld.steam.game',
                    unknownField: 1,
                },
                app: { uuid: 'not-a-uuid', window: { width: 'x' } },
            }),
        );
        const store = open();
        const s = store.get();
        expect(s.locale).toBe('en');
        expect(s.appearance).toEqual({ theme: 'dark', background: 'active:1', backgroundOpacity: 0.35, textFont: 'lexend', headingFont: 'same', textSize: 'md' });
        expect(s.startup).toEqual(defaultSettings(cacheDefault).startup);
        expect(s.integrations).toEqual({ nxmLinks: true, discordRpc: true, userCount: false });
        expect(s.updates).toEqual({ auto: true, checkGames: false });
        expect(s.cacheDir).toBe(cacheDefault);
        expect(s.activeGameId).toBe('palworld.steam.game');
        expect(store.uuid).toMatch(/^[0-9a-f-]{36}$/);
        expect(store.windowState).toBeNull();
        expect(s).not.toHaveProperty('unknownField');
    });

    it('keeps the user-count ping off for older settings files and remembers turning it on', () => {
        writeFileSync(join(stateDir, 'settings.json'), JSON.stringify({ version: 1, settings: { integrations: { nxmLinks: false, discordRpc: false } } }));
        expect(open().get().integrations.userCount).toBe(false);
        open().update({ integrations: { userCount: true } });
        expect(open().get().integrations).toEqual({ nxmLinks: false, discordRpc: false, userCount: true });
    });

    it('keeps font choices across reloads and drops invalid ones field by field', () => {
        const first = open();
        first.update({ appearance: { textFont: 'nunito', headingFont: 'source-sans-3', textSize: 'lg' } });
        expect(open().get().appearance).toMatchObject({ textFont: 'nunito', headingFont: 'source-sans-3', textSize: 'lg' });

        writeFileSync(
            join(stateDir, 'settings.json'),
            JSON.stringify({
                version: 1,
                // Fonts that were offered before (Lexend Zetta, installed and custom fonts) fall back too.
                settings: { appearance: { theme: 'dark', textFont: 'custom:Comic Neue', headingFont: 'lexend-zetta', textSize: 'huge' } },
            }),
        );
        expect(open().get().appearance).toMatchObject({ theme: 'dark', textFont: 'lexend', headingFont: 'same', textSize: 'md' });
    });

    it('rejects font updates that are not valid choices', () => {
        const store = open();
        expect(() => store.update({ appearance: { textFont: 'verdana' } })).toThrow(/Invalid settings/);
        expect(() => store.update({ appearance: { textFont: 'same' } })).toThrow(/Invalid settings/);
        expect(() => store.update({ appearance: { textSize: 'xl' as never } })).toThrow(/Invalid settings/);
        expect(store.get().appearance.textFont).toBe('lexend');
    });

    it('moves a corrupt file aside and uses defaults', () => {
        writeFileSync(join(stateDir, 'settings.json'), '{ this is not json');
        const store = open({ readLegacy: () => ({ locale: 'fr' }) });
        expect(store.get()).toEqual(defaultSettings(cacheDefault));
        const files = readdirSync(stateDir);
        expect(files.some((f) => f.startsWith('settings.json.corrupt-'))).toBe(true);
        expect(files).toContain('settings.json');
        // a corrupt file is not a missing file: no legacy re-import
    });

    it('reads a file saved with a byte order mark (old Notepad, PowerShell)', () => {
        const first = open();
        first.update({ locale: 'fr' });
        const file = join(stateDir, 'settings.json');
        writeFileSync(file, `﻿${readFileSync(file, 'utf8')}`);
        const store = open();
        expect(store.get().locale).toBe('fr');
        expect(store.uuid).toBe(first.uuid);
        expect(readdirSync(stateDir).filter((name) => name.startsWith('settings.json.'))).toEqual([]);
    });

    it('leaves a file it could not read as it is, and saves over it only once a copy is kept', () => {
        // a folder where the file should be: reading fails, which says nothing about its content
        const file = join(stateDir, 'settings.json');
        mkdirSync(file);
        writeFileSync(join(file, 'inside.txt'), 'what was there');
        const error = vi.fn();
        const store = open({ logger: { ...nullLogger, error } });
        expect(store.get()).toEqual(defaultSettings(cacheDefault));
        expect(error).toHaveBeenCalledWith(expect.stringContaining('could not be read'), expect.anything());
        // nothing was written over it or moved at start-up
        expect(readdirSync(stateDir)).toEqual(['settings.json']);
        expect(readFileSync(join(file, 'inside.txt'), 'utf8')).toBe('what was there');

        store.update({ locale: 'fr' });
        const aside = readdirSync(stateDir).filter((name) => name.startsWith('settings.json.unread-'));
        expect(aside).toHaveLength(1);
        expect(readFileSync(join(stateDir, aside[0] ?? '', 'inside.txt'), 'utf8')).toBe('what was there');
        expect((readFile()['settings'] as Settings).locale).toBe('fr');
    });

    it('deep-merges updates and validates them', () => {
        const store = open();
        const next = store.update({ appearance: { theme: 'ocean' }, startup: { minimizeToTray: true } });
        expect(next.appearance).toEqual({ theme: 'ocean', background: 'active:1', backgroundOpacity: 0.35, textFont: 'lexend', headingFont: 'same', textSize: 'md' });
        expect(next.startup).toEqual({ launchAtLogin: false, startMinimized: false, minimizeToTray: true });
        expect(readFile()['settings']).toEqual(next);

        expect(() => store.update({ appearance: { backgroundOpacity: 2 } })).toThrow(/Invalid settings/);
        expect(() => store.update({ cacheDir: '/x' } as never)).toThrow(/Invalid settings/);
        expect(store.get().appearance.backgroundOpacity).toBe(0.35);
    });

    it('saves the network and installs sections and announces the change', () => {
        const emit = vi.fn();
        const store = open({ emit });
        const listener = vi.fn();
        store.onChange(listener);
        const next = store.update({ network: { proxy: 'custom', proxyUrl: 'http://127.0.0.1:7890' }, installs: { skipManaged: false } });
        expect(next.network).toEqual({ proxy: 'custom', proxyUrl: 'http://127.0.0.1:7890' });
        expect(next.installs).toEqual({ skipManaged: false });
        expect(readFile()['settings']).toEqual(next);
        expect(listener).toHaveBeenCalledTimes(1);
        const [after, before] = listener.mock.calls[0] as [Settings, Settings];
        expect(after.network.proxy).toBe('custom');
        expect(before.network.proxy).toBe('system');
        expect(after.installs.skipManaged).toBe(false);
        expect(emit).toHaveBeenCalledWith(expect.objectContaining({ network: next.network, installs: next.installs }));
        // A partial section keeps its other keys, and the values survive a restart.
        store.update({ network: { proxy: 'none' } });
        expect(open().get()).toMatchObject({ network: { proxy: 'none', proxyUrl: 'http://127.0.0.1:7890' }, installs: { skipManaged: false } });
        expect(() => store.update({ network: { proxy: 'custom', proxyUrl: 'nope' } })).toThrow(/Invalid settings/);
    });

    it('merges every section the patch schema accepts', () => {
        // One value per key of the schema: a section added to the schema but not merged fails here.
        const patch: Required<SettingsPatch> = {
            locale: 'de',
            appearance: { theme: 'ocean' },
            startup: { minimizeToTray: true },
            integrations: { userCount: true },
            updates: { auto: false },
            network: { proxy: 'none' },
            installs: { skipManaged: false },
            devtools: true,
            onboarded: true,
        };
        expect(Object.keys(patch).sort()).toEqual(Object.keys(settingsPatchSchema.shape).sort());
        const defaults = defaultSettings(cacheDefault);
        const merged = mergeSettingsPatch(defaults, patch) as unknown as Record<string, unknown>;
        for (const key of Object.keys(patch)) expect(merged[key], key).not.toEqual((defaults as unknown as Record<string, unknown>)[key]);
        expect(open().update(patch)).toEqual(merged);
    });

    it('notifies listeners and the emitter with (next, previous), and not for no-op updates', () => {
        const emit = vi.fn();
        const store = open({ emit });
        const listener = vi.fn();
        const unsubscribe = store.onChange(listener);
        store.update({ devtools: true });
        expect(listener).toHaveBeenCalledTimes(1);
        const [next, previous] = listener.mock.calls[0] as [Settings, Settings];
        expect(next.devtools).toBe(true);
        expect(previous.devtools).toBe(false);
        expect(emit).toHaveBeenCalledWith(expect.objectContaining({ devtools: true }));

        store.update({ devtools: true });
        expect(listener).toHaveBeenCalledTimes(1);

        unsubscribe();
        store.update({ devtools: false });
        expect(listener).toHaveBeenCalledTimes(1);
        expect(emit).toHaveBeenCalledTimes(2);
    });

    it('isolates listener failures and returned objects', () => {
        const store = open();
        store.onChange(() => {
            throw new Error('boom');
        });
        const result = store.update({ locale: 'es' });
        result.locale = 'mutated';
        expect(store.get().locale).toBe('es');
    });

    it('setCacheDir creates the folder and requires an absolute path', () => {
        const store = open();
        const dir = join(root, 'new', 'cache');
        expect(store.setCacheDir(dir).cacheDir).toBe(dir);
        expect(existsSync(dir)).toBe(true);
        expect(() => store.setCacheDir('relative')).toThrow(/absolute/);
    });

    it('setActiveGame stores the id', () => {
        const store = open();
        expect(store.setActiveGame('palworld.steam.game').activeGameId).toBe('palworld.steam.game');
        expect(store.setActiveGame(null).activeGameId).toBeNull();
    });
});

describe('writeFileAtomic', () => {
    it('replaces the file and leaves no temp files', () => {
        const target = join(root, 'data.json');
        writeFileAtomic(target, 'one');
        writeFileAtomic(target, 'two');
        expect(readFileSync(target, 'utf8')).toBe('two');
        expect(readdirSync(root).filter((f) => f.endsWith('.tmp'))).toEqual([]);
    });

    it('keeps the original intact when the rename fails', () => {
        const target = join(root, 'blocked');
        mkdirSync(target);
        writeFileSync(join(target, 'keep.txt'), 'x');
        expect(() => writeFileAtomic(target, 'new')).toThrow();
        expect(readFileSync(join(target, 'keep.txt'), 'utf8')).toBe('x');
        expect(readdirSync(root).filter((f) => f.endsWith('.tmp'))).toEqual([]);
    });
});

describe('legacy migration', () => {
    const legacyAppdata = (cacheDir: string): Record<string, unknown> => ({
        locale: 'ja',
        uuid: '0B3B5C0A-1111-4222-8333-944445555666',
        'auto-boot': true,
        'auto-play': true,
        'auto-tiny': true,
        'tiny-tray': true,
        'nxm-links': true,
        'app-cache': cacheDir,
        'allow-rpc': false,
        'do-update': false,
        'show-cwin': true,
        'api-keys': { nexus: 'legacy-nexus-api-key-123' },
        windows: { main: { x: 10, y: 20, width: 1400, height: 900 } },
        games: { active: 'palworld.steam.game', palworld: { path: 'C:/x' } },
    });

    it('imports the legacy store when settings.json does not exist', () => {
        const userData = join(root, 'UE Mod Hub');
        const legacyCache = join(root, 'OldCache');
        mkdirSync(userData, { recursive: true });
        mkdirSync(legacyCache);
        const legacyPath = join(userData, '[dek.ue.appdata].json');
        const legacyJson = JSON.stringify(legacyAppdata(legacyCache));
        writeFileSync(legacyPath, legacyJson);

        const store = open({ readLegacy: () => readLegacyStore(userData, '[dek.ue.appdata]') });
        expect(store.get()).toEqual({
            locale: 'ja',
            appearance: { theme: 'auto', background: 'active:1', backgroundOpacity: 0.35, textFont: 'lexend', headingFont: 'same', textSize: 'md' },
            startup: { launchAtLogin: true, startMinimized: true, minimizeToTray: true },
            integrations: { nxmLinks: true, discordRpc: false, userCount: false },
            updates: { auto: false, checkGames: false },
            network: { proxy: 'system', proxyUrl: '' },
            installs: { skipManaged: true },
            devtools: true,
            onboarded: true,
            cacheDir: legacyCache,
            activeGameId: 'palworld.steam.game',
        });
        expect(store.uuid).toBe('0b3b5c0a-1111-4222-8333-944445555666');
        expect(store.windowState).toEqual({ x: 10, y: 20, width: 1400, height: 900, maximized: false });
        expect(store.legacySecretsMigrated).toBe(false);
        // the legacy file is never modified
        expect(readFileSync(legacyPath, 'utf8')).toBe(legacyJson);

        // second launch: settings.json exists, legacy is not read again
        const readLegacy = vi.fn(() => ({ locale: 'fr' }));
        const again = open({ readLegacy });
        expect(readLegacy).not.toHaveBeenCalled();
        expect(again.get().locale).toBe('ja');
    });

    it('ignores a legacy cache dir that is missing or relative, and bad values', () => {
        const defaults = defaultSettings(cacheDefault);
        const missing = migrateLegacySettings({ 'app-cache': join(root, 'does-not-exist'), 'auto-boot': 'yes', locale: '' }, defaults);
        expect(missing.settings.cacheDir).toBe(cacheDefault);
        expect(missing.settings.startup.launchAtLogin).toBe(false);
        expect(missing.settings.locale).toBe('en');
        expect(migrateLegacySettings({ 'app-cache': 'relative' }, defaults, () => true).settings.cacheDir).toBe(cacheDefault);
        expect(migrateLegacySettings({ uuid: 'nope' }, defaults).uuid).toBeNull();
        expect(migrateLegacySettings({ 'games.active': 'flat.key.style' }, defaults).settings.activeGameId).toBe('flat.key.style');
    });

    it('extracts the nexus key', () => {
        expect(migrateLegacySecrets(legacyAppdata(root)).nexusKey).toBe('legacy-nexus-api-key-123');
        expect(migrateLegacySecrets(null)).toEqual({ nexusKey: null });
    });
});
