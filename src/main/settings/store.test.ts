import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Settings } from '@shared/types';
import { nullLogger } from '../base/logger';
import { readLegacyStore } from '../base/legacy-store';
import { serverIdFromAddress } from '../base/ids';
import { writeFileAtomic } from './atomic';
import { migrateLegacySecrets, migrateLegacySettings } from './migrate';
import { defaultSettings } from './schema';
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
            integrations: { nxmLinks: false, discordRpc: true },
            updates: { auto: true },
            devtools: false,
            onboarded: false,
            cacheDir: cacheDefault,
            activeGameId: null,
        });
        const file = readFile();
        expect(file['settings']).toEqual(store.get());
        expect(store.uuid).toMatch(/^[0-9a-f-]{36}$/);
        expect(store.migratedFromLegacy).toBe(false);
    });

    it('never exposes internal fields through get()', () => {
        const store = open();
        store.setWindowState({ x: 1, y: 2, width: 1000, height: 700, maximized: true });
        const keys = Object.keys(store.get()).sort();
        expect(keys).toEqual(['activeGameId', 'appearance', 'cacheDir', 'devtools', 'integrations', 'locale', 'onboarded', 'startup', 'updates']);
        expect(readFile()['app']).toMatchObject({ window: { x: 1, y: 2, width: 1000, height: 700, maximized: true } });
    });

    it('keeps uuid and values across reloads', () => {
        const first = open();
        first.update({ locale: 'de' });
        const second = open();
        expect(second.uuid).toBe(first.uuid);
        expect(second.get().locale).toBe('de');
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
        expect(s.integrations).toEqual({ nxmLinks: true, discordRpc: true });
        expect(s.updates).toEqual({ auto: true });
        expect(s.cacheDir).toBe(cacheDefault);
        expect(s.activeGameId).toBe('palworld.steam.game');
        expect(store.uuid).toMatch(/^[0-9a-f-]{36}$/);
        expect(store.windowState).toBeNull();
        expect(s).not.toHaveProperty('unknownField');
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
        expect(store.migratedFromLegacy).toBe(false);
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
        expect(store.migratedFromLegacy).toBe(true);
        expect(store.get()).toEqual({
            locale: 'ja',
            appearance: { theme: 'auto', background: 'active:1', backgroundOpacity: 0.35, textFont: 'lexend', headingFont: 'same', textSize: 'md' },
            startup: { launchAtLogin: true, startMinimized: true, minimizeToTray: true },
            integrations: { nxmLinks: true, discordRpc: false },
            updates: { auto: false },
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

    it('extracts the nexus key and dot-nested server passwords', () => {
        const userData = join(root, 'UE Mod Hub');
        mkdirSync(userData, { recursive: true });
        writeFileSync(
            join(userData, '[dek.ue.server.pass].json'),
            // electron-store nested "http://1.2.3.4:8211" on its dots
            JSON.stringify({ 'http://1': { 2: { 3: { '4:8211': 'secret-pass' } } }, 'flat-host': 'pw2', bad: 5 }),
        );
        const result = migrateLegacySecrets(legacyAppdata(root), readLegacyStore(userData, '[dek.ue.server.pass]'));
        expect(result.nexusKey).toBe('legacy-nexus-api-key-123');
        expect(result.serverPasswords).toEqual({
            [serverIdFromAddress('http://1.2.3.4:8211')]: 'secret-pass',
            [serverIdFromAddress('flat-host')]: 'pw2',
        });
        expect(migrateLegacySecrets(null, null)).toEqual({ nexusKey: null, serverPasswords: {} });
    });
});
