import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GameConfigDraft } from '@shared/types';
import { makeTempDir, writeTree } from '../../testing/fake-core';
import { DEFAULT_COLOURS, MIGRATION_MARKER, applyDraft, configDownloads, configPrefix, draftFromFolder, installExtractedConfig, installedConfigName, keyFromName, plainLine, syncBuiltinConfigs, writeColours } from './user-configs';

let temp: { dir: string; cleanup: () => void };
beforeEach(() => {
    temp = makeTempDir('user-configs');
});
afterEach(() => temp.cleanup());

const draft = (over: Partial<GameConfigDraft> = {}): GameConfigDraft => ({
    name: 'Foo',
    description: '',
    nexusSlug: '',
    variant: 'game',
    platform: 'steam',
    projectRoot: 'Foo',
    exe: 'Foo',
    steamAppId: '',
    launchViaSteam: false,
    loaders: { ue4ss: true, dna: false },
    colours: null,
    ...over,
});

describe('syncBuiltinConfigs', () => {
    const builtin = () => join(temp.dir, 'builtin');
    const user = () => join(temp.dir, 'user');
    const none = { copied: [], updated: [], kept: [], failed: [] };
    const gameJson = (key: string) => readFileSync(join(user(), key, 'game.json'), 'utf8');
    beforeEach(() => {
        writeTree(builtin(), { 'palworld/game.json': '{"v":1}', 'palworld/card.webp': 'x', 'palworld/notes.exe': 'x', 'README.md': '# hi', 'no-config/card.webp': 'x' });
    });

    it('copies the shipped configs once for someone updating, leaving their own folders alone', () => {
        writeTree(user(), { 'palworld-mine/game.json': '{}' });
        expect(syncBuiltinConfigs(builtin(), user(), true)).toEqual({ ...none, copied: ['palworld'] });
        expect(existsSync(join(user(), 'palworld', 'card.webp'))).toBe(true);
        expect(existsSync(join(user(), 'palworld', 'notes.exe'))).toBe(false);
        expect(existsSync(join(user(), 'no-config'))).toBe(false);
        expect(syncBuiltinConfigs(builtin(), user(), true)).toEqual(none);
    });

    it('copies only the configs of games the user manages, and keeps an unedited managed copy up to date', () => {
        writeTree(builtin(), { 'tekken8/game.json': '{"v":1}' });
        expect(syncBuiltinConfigs(builtin(), user(), true, undefined, new Set(['palworld']))).toEqual({ ...none, copied: ['palworld'] });
        expect(existsSync(join(user(), 'tekken8'))).toBe(false);
        // A later app update changes both, and ships a new game: only the managed copy follows.
        writeTree(builtin(), { 'palworld/game.json': '{"v":2}', 'tekken8/game.json': '{"v":2}', 'hogwarts-legacy/game.json': '{}' });
        expect(syncBuiltinConfigs(builtin(), user(), true, undefined, new Set(['palworld']))).toEqual({ ...none, updated: ['palworld'] });
        expect(gameJson('palworld')).toBe('{"v":2}');
        expect(existsSync(join(user(), 'tekken8'))).toBe(false);
        expect(existsSync(join(user(), 'hogwarts-legacy'))).toBe(false);
    });

    it('gives a fresh install no games, and never copies later, not even a config shipped later', () => {
        expect(syncBuiltinConfigs(builtin(), user(), false)).toEqual(none);
        expect(existsSync(join(user(), MIGRATION_MARKER))).toBe(true);
        expect(syncBuiltinConfigs(builtin(), user(), true)).toEqual(none);
        writeTree(builtin(), { 'tekken8/game.json': '{}' });
        expect(syncBuiltinConfigs(builtin(), user(), true)).toEqual(none);
        expect(existsSync(join(user(), 'palworld'))).toBe(false);
        expect(existsSync(join(user(), 'tekken8'))).toBe(false);
    });

    it('replaces an unedited copy when the shipped config changes, and copies a config shipped for the first time', () => {
        syncBuiltinConfigs(builtin(), user(), true);
        writeTree(join(user(), 'palworld'), { 'my-notes.txt': 'mine' });
        // The app update: a fixed game.json, a new background, the card gone, and a new game.
        writeTree(builtin(), { 'palworld/game.json': '{"v":2}', 'palworld/bg1.webp': 'b', 'tekken8/game.json': '{}' });
        rmSync(join(builtin(), 'palworld', 'card.webp'));
        expect(syncBuiltinConfigs(builtin(), user(), true)).toEqual({ ...none, copied: ['tekken8'], updated: ['palworld'] });
        expect(gameJson('palworld')).toBe('{"v":2}');
        expect(existsSync(join(user(), 'palworld', 'bg1.webp'))).toBe(true);
        expect(existsSync(join(user(), 'palworld', 'card.webp'))).toBe(false);
        expect(readFileSync(join(user(), 'palworld', 'my-notes.txt'), 'utf8')).toBe('mine');
        expect(existsSync(join(user(), 'tekken8', 'game.json'))).toBe(true);
        // Nothing more to do, and the next update is applied again.
        expect(syncBuiltinConfigs(builtin(), user(), true)).toEqual(none);
        writeTree(builtin(), { 'palworld/game.json': '{"v":3}' });
        expect(syncBuiltinConfigs(builtin(), user(), true)).toEqual({ ...none, updated: ['palworld'] });
        expect(gameJson('palworld')).toBe('{"v":3}');
    });

    it('never replaces a copy the user edited, also not after later updates', () => {
        syncBuiltinConfigs(builtin(), user(), true);
        writeFileSync(join(user(), 'palworld', 'game.json'), '{"mine":true}');
        writeTree(builtin(), { 'palworld/game.json': '{"v":2}' });
        expect(syncBuiltinConfigs(builtin(), user(), true)).toEqual({ ...none, kept: ['palworld'] });
        expect(gameJson('palworld')).toBe('{"mine":true}');
        // Even when the user's file later equals an old shipped version again.
        writeFileSync(join(user(), 'palworld', 'game.json'), '{"v":2}');
        writeTree(builtin(), { 'palworld/game.json': '{"v":3}' });
        expect(syncBuiltinConfigs(builtin(), user(), true)).toEqual(none);
        expect(gameJson('palworld')).toBe('{"v":2}');
    });

    it('counts a changed picture or theme as an edit too', () => {
        syncBuiltinConfigs(builtin(), user(), true);
        writeFileSync(join(user(), 'palworld', 'theme.css'), ':root { --dek-body-color: #111111; }');
        writeTree(builtin(), { 'palworld/game.json': '{"v":2}' });
        expect(syncBuiltinConfigs(builtin(), user(), true)).toEqual({ ...none, kept: ['palworld'] });
        expect(gameJson('palworld')).toBe('{"v":1}');
    });

    it('does not bring back a config the user deleted, nor touch a folder of theirs with a shipped name', () => {
        writeTree(builtin(), { 'tekken8/game.json': '{}' });
        writeTree(user(), { 'tekken8/game.json': '{"mine":true}' });
        expect(syncBuiltinConfigs(builtin(), user(), true)).toEqual({ ...none, copied: ['palworld'] });
        rmSync(join(user(), 'palworld'), { recursive: true });
        writeTree(builtin(), { 'palworld/game.json': '{"v":2}', 'tekken8/game.json': '{"v":2}' });
        expect(syncBuiltinConfigs(builtin(), user(), true)).toEqual(none);
        expect(existsSync(join(user(), 'palworld'))).toBe(false);
        expect(gameJson('tekken8')).toBe('{"mine":true}');
        // Deleted for good: a later update, or the user putting a folder back, changes nothing.
        writeTree(user(), { 'palworld/game.json': '{"v":2}' });
        writeTree(builtin(), { 'palworld/game.json': '{"v":3}' });
        expect(syncBuiltinConfigs(builtin(), user(), true)).toEqual(none);
        expect(gameJson('palworld')).toBe('{"v":2}');
    });

    it('takes over from the marker of an older version: identical copies are tracked, others left alone for good', () => {
        writeTree(builtin(), { 'tekken8/game.json': '{"t":1}', 'ff7remake/game.json': '{}' });
        // What the older version left: its date marker, an untouched copy, and a copy that differs.
        writeTree(user(), { [MIGRATION_MARKER]: '2026-01-01T00:00:00.000Z\n', 'palworld/game.json': '{"v":1}', 'palworld/card.webp': 'x', 'tekken8/game.json': '{"t":0}' });
        expect(syncBuiltinConfigs(builtin(), user(), true)).toEqual({ ...none, kept: ['tekken8'] });
        // ff7remake is missing: deleted or new, which can not be told apart, so it is not copied.
        expect(existsSync(join(user(), 'ff7remake'))).toBe(false);
        expect(JSON.parse(readFileSync(join(user(), MIGRATION_MARKER), 'utf8'))).toMatchObject({ version: 2, deliver: true, configs: { tekken8: null, ff7remake: null } });

        writeTree(builtin(), { 'palworld/game.json': '{"v":2}', 'tekken8/game.json': '{"t":2}', 'ff7remake/game.json': '{"f":2}', 'mgs-delta/game.json': '{}' });
        expect(syncBuiltinConfigs(builtin(), user(), true)).toEqual({ ...none, copied: ['mgs-delta'], updated: ['palworld'] });
        expect(gameJson('palworld')).toBe('{"v":2}');
        expect(gameJson('tekken8')).toBe('{"t":0}');
        expect(existsSync(join(user(), 'ff7remake'))).toBe(false);
    });

    describe('with the state kept in the state folder', () => {
        const stateFile = () => join(temp.dir, 'state', 'builtin-configs.json');
        const sync = () => syncBuiltinConfigs(builtin(), user(), true, stateFile());

        it('keeps deleted configs deleted when the user empties the games folder, marker and all', () => {
            writeTree(builtin(), { 'tekken8/game.json': '{}' });
            expect(sync()).toEqual({ ...none, copied: ['palworld', 'tekken8'] });
            expect(JSON.parse(readFileSync(stateFile(), 'utf8'))).toEqual(JSON.parse(readFileSync(join(user(), MIGRATION_MARKER), 'utf8')));
            // Everything in the folder deleted by hand, the marker with it.
            rmSync(user(), { recursive: true });
            expect(sync()).toEqual(none);
            expect(existsSync(join(user(), 'palworld'))).toBe(false);
            // Also not after an app update, which still brings a config shipped for the first time.
            writeTree(builtin(), { 'palworld/game.json': '{"v":2}', 'mgs-delta/game.json': '{}' });
            expect(sync()).toEqual({ ...none, copied: ['mgs-delta'] });
            expect(existsSync(join(user(), 'palworld'))).toBe(false);
            expect(existsSync(join(user(), 'tekken8'))).toBe(false);
        });

        it('takes over the marker of a version that had no state file, so emptying the folder later changes nothing', () => {
            expect(syncBuiltinConfigs(builtin(), user(), true)).toEqual({ ...none, copied: ['palworld'] });
            expect(existsSync(stateFile())).toBe(false);
            expect(sync()).toEqual(none);
            expect(existsSync(stateFile())).toBe(true);
            rmSync(user(), { recursive: true });
            expect(sync()).toEqual(none);
            expect(existsSync(join(user(), 'palworld'))).toBe(false);
        });

        it('settles a replace that was cut short: the old folder is put back and updated again, never left half done', () => {
            sync();
            writeTree(join(user(), 'palworld'), { 'my-notes.txt': 'mine' });
            writeTree(builtin(), { 'palworld/game.json': '{"v":2}', 'palworld/bg1.webp': 'b' });
            // The app closed between the two renames: the config moved aside, its replacement only half copied.
            renameSync(join(user(), 'palworld'), join(user(), '.palworld.outgoing'));
            writeTree(join(user(), '.palworld.incoming'), { 'game.json': '{"v":2}' });
            expect(sync()).toEqual({ ...none, updated: ['palworld'] });
            expect(gameJson('palworld')).toBe('{"v":2}');
            expect(existsSync(join(user(), 'palworld', 'bg1.webp'))).toBe(true);
            expect(readFileSync(join(user(), 'palworld', 'my-notes.txt'), 'utf8')).toBe('mine');
            expect(readdirSync(user()).filter((name) => name.startsWith('.palworld'))).toEqual([]);
        });

        it('tracks a first copy that was made but not yet written down, instead of taking it for the user\'s own folder', () => {
            // The copy is there, the state is not: the app closed before it was saved.
            writeTree(user(), { 'palworld/game.json': '{"v":1}', 'palworld/card.webp': 'x' });
            expect(sync()).toEqual(none);
            writeTree(builtin(), { 'palworld/game.json': '{"v":2}' });
            expect(sync()).toEqual({ ...none, updated: ['palworld'] });
            expect(gameJson('palworld')).toBe('{"v":2}');
        });
    });

    it('an older marker with no identical copy means nothing is ever copied', () => {
        writeTree(user(), { [MIGRATION_MARKER]: 'x' });
        expect(syncBuiltinConfigs(builtin(), user(), true)).toEqual(none);
        writeTree(builtin(), { 'tekken8/game.json': '{}' });
        expect(syncBuiltinConfigs(builtin(), user(), true)).toEqual(none);
        expect(existsSync(join(user(), 'tekken8'))).toBe(false);
    });
});

describe('applyDraft', () => {
    it('changes only what the editor shows and keeps the rest of game.json', () => {
        const raw = {
            $schema: './game.schema.json',
            name: 'Old',
            appNexusModId: 5,
            variants: {
                game: {
                    platforms: { steam: { projectRoot: 'Old', exe: 'Old', appId: '1' }, xbox: { projectRoot: 'Old', exe: 'gamelaunchhelper' } },
                    modloaders: { ue4ss: { required: true, source: { type: 'url', url: 'https://x.test/u.zip' } } },
                },
                server: { platforms: { steam: { projectRoot: 'Old', exe: 'OldServer' } } },
            },
        };
        const out = applyDraft(raw, draft({ name: 'New', steamAppId: '', loaders: { ue4ss: false, dna: true }, exe: 'New.exe' })) as typeof raw & { variants: { game: { modloaders: Record<string, unknown> } } };
        expect(out).toMatchObject({ $schema: './game.schema.json', name: 'New', appNexusModId: 5, variants: { server: raw.variants.server } });
        expect(out.variants.game.platforms).toEqual({ steam: { projectRoot: 'Foo', exe: 'New' }, xbox: raw.variants.game.platforms.xbox });
        expect(out.variants.game.modloaders['ue4ss']).toEqual({ required: true, source: { type: 'url', url: 'https://x.test/u.zip' }, enabled: false });
        expect(out.variants.game.modloaders['dna']).toMatchObject({ sources: [{ type: 'github' }] });
        expect(raw.name).toBe('Old');
    });

    it('launches through Steam only with an app id', () => {
        const target = (d: GameConfigDraft) => (applyDraft({}, d) as { variants: { game: { platforms: { steam: Record<string, unknown> } } } }).variants.game.platforms.steam;
        expect(target(draft({ launchViaSteam: true }))).not.toHaveProperty('launchViaStore');
        expect(target(draft({ launchViaSteam: true, steamAppId: '42' }))).toMatchObject({ appId: '42', launchViaStore: true });
    });
});

describe('theme colours', () => {
    it('writes the editor colours into theme.css, keeping other lines, and reads them back', () => {
        const folder = join(temp.dir, 'g');
        mkdirSync(folder);
        writeFileSync(join(folder, 'game.json'), JSON.stringify({ name: 'G', variants: { game: { platforms: { steam: { projectRoot: 'G', exe: 'G' } } } } }));
        writeFileSync(join(folder, 'theme.css'), ':root {\n\t--dek-body-color: #abc;\n\t--dek-danger-normal: #ff0000;\n}\n');
        expect(draftFromFolder(folder).colours?.['--dek-body-color']).toBe('#aabbcc');
        writeColours(folder, { ...DEFAULT_COLOURS, '--dek-body-color': '#123456' });
        const css = readFileSync(join(folder, 'theme.css'), 'utf8');
        expect(css).toContain('--dek-body-color: #123456');
        expect(css).toContain('--dek-danger-normal: #ff0000');
        expect(css).toContain('--dek-warning-normal: #d0a35a');
        writeColours(folder, null);
        expect(existsSync(join(folder, 'theme.css'))).toBe(false);
    });
});

describe('archives and keys', () => {
    const entry = (path: string) => ({ path, isDirectory: false, sizeBytes: 1 });
    it('finds game.json at the top or in one folder', () => {
        expect(configPrefix([entry('game.json'), entry('card.webp')])).toBe('');
        expect(configPrefix([entry('my-game/game.json')])).toBe('my-game/');
        expect(configPrefix([entry('a/game.json'), entry('b/game.json')])).toBeNull();
        expect(configPrefix([entry('a/b/game.json')])).toBeNull();
    });
    it('makes keys from names', () => {
        expect(keyFromName('Stellar Blade™ (Demo)')).toBe('stellar-blade-demo');
        expect(keyFromName('!!!')).toBe('game');
        // Never a name Windows keeps for a device: a folder of that name can not be made.
        for (const name of ['CON', 'nul', 'Aux', 'COM1', 'lpt9', 'PRN!']) expect(keyFromName(name)).toBe('game');
        expect(keyFromName('Console')).toBe('console');
    });
});

describe('installing an extracted config', () => {
    const userRoot = () => join(temp.dir, 'user');
    const extracted = (files: Record<string, string>) => {
        const dir = join(temp.dir, 'staging', 'palworld');
        writeTree(dir, files);
        return { dir, staging: join(temp.dir, 'staging'), key: 'palworld', name: 'Free Skins', json: {} };
    };

    it('names the installed config an archive of that key replaces, whatever the archive calls itself', () => {
        expect(installedConfigName(userRoot(), 'palworld')).toBeNull();
        writeTree(userRoot(), { 'palworld/game.json': JSON.stringify({ name: 'Pal\u202Eworld' }), 'broken/game.json': '{' });
        expect(installedConfigName(userRoot(), 'palworld')).toBe('Palworld');
        expect(installedConfigName(userRoot(), 'broken')).toBe('broken');
    });

    it('replaces the whole folder, and leaves the installed config as it was when it can not', () => {
        writeTree(userRoot(), { 'palworld/game.json': '{"old":true}', 'palworld/card.webp': 'old', 'palworld/bg1.webp': 'old' });
        installExtractedConfig(extracted({ 'game.json': '{"new":true}', 'card.png': 'new' }), userRoot());
        expect(readdirSync(join(userRoot(), 'palworld')).sort()).toEqual(['card.png', 'game.json']);
        expect(readFileSync(join(userRoot(), 'palworld', 'game.json'), 'utf8')).toBe('{"new":true}');
        // The source is gone halfway (the temp folder cleared): nothing of the installed config is lost.
        expect(() => installExtractedConfig({ ...extracted({}), dir: join(temp.dir, 'missing') }, userRoot())).toThrow();
        expect(readFileSync(join(userRoot(), 'palworld', 'game.json'), 'utf8')).toBe('{"new":true}');
        expect(readdirSync(userRoot())).toEqual(['palworld']);
    });
});

describe('plainLine', () => {
    it('drops the characters that reorder or hide text, and keeps it on one line', () => {
        expect(plainLine('Free Skins \u202Egnp.exe')).toBe('Free Skins gnp.exe');
        expect(plainLine('\u2066Pal\u200Bworld\u2069\u200F')).toBe('Palworld');
        expect(plainLine('  one\r\ntwo\tthree\u0000 ')).toBe('one two three');
        expect(plainLine('Stellar Blade™ – Édition')).toBe('Stellar Blade™ – Édition');
    });
});

describe('configDownloads', () => {
    it('lists every UE4SS setting a config overrides, with the value it writes, once', () => {
        const ue4ss = (settings: Record<string, unknown>) => ({ source: { type: 'github', repo: 'UE4SS-RE/RE-UE4SS' }, settings });
        const config = {
            name: 'Foo',
            variants: {
                game: { platforms: { steam: { projectRoot: 'Foo', exe: 'Foo' } }, modloaders: { ue4ss: ue4ss({ 'Overrides.ModsFolderPath': 'Other\u202EMods', 'General.bUseUObjectArrayCache': false, 'Debug.GuiConsoleFontScaling': 1.5 }) } },
                // The same override in another edition is listed once; another value for it is listed too.
                server: { platforms: { steam: { projectRoot: 'Foo', exe: 'FooServer' } }, modloaders: { ue4ss: ue4ss({ 'General.bUseUObjectArrayCache': false, 'Debug.GuiConsoleFontScaling': 2 }) } },
                // A loader that is switched off can still be installed once it is found: its overrides count.
                demo: { platforms: { steam: { projectRoot: 'Foo', exe: 'FooDemo' } }, modloaders: { ue4ss: { ...ue4ss({ 'General.Hidden': 'yes' }), enabled: false } } },
            },
        };
        expect(configDownloads(config).settings).toEqual([
            { loader: 'ue4ss', key: 'Overrides.ModsFolderPath', value: 'OtherMods' },
            { loader: 'ue4ss', key: 'General.bUseUObjectArrayCache', value: 'false' },
            { loader: 'ue4ss', key: 'Debug.GuiConsoleFontScaling', value: '1.5' },
            { loader: 'ue4ss', key: 'General.Hidden', value: 'yes' },
            { loader: 'ue4ss', key: 'Debug.GuiConsoleFontScaling', value: '2' },
        ]);
    });

    it('lists every loader source and every patch target with its host, across editions', () => {
        const HASH = 'ab'.repeat(32);
        const loaders = {
            ue4ss: {
                sources: [{ type: 'github', repo: 'UE4SS-RE/RE-UE4SS', tag: 'v3.0.1' }, { type: 'url', url: 'https://files.example.com/x/UE4SS.zip?token=secret', sha256: HASH }],
                patches: { 'Foo/Binaries/Win64/Mods/a.lua': 'https://raw.example.org/a.lua', 'Foo.exe': { url: 'https://evil.example.net/Foo.exe', sha256: HASH } },
            },
            dna: { enabled: false, source: { type: 'nexus', game: 'site', modId: 42 }, parts: [{ id: 'profile', name: 'Profile', source: { type: 'url', url: 'https://parts.example.com/p.zip' } }] },
        };
        const config = {
            name: 'Foo',
            variants: {
                game: { platforms: { steam: { projectRoot: 'Foo', exe: 'Foo' } }, modloaders: loaders },
                // The same loader again in another edition is listed once.
                server: { platforms: { steam: { projectRoot: 'Foo', exe: 'FooServer' } }, modloaders: { ue4ss: loaders.ue4ss } },
            },
        };
        expect(configDownloads(config)).toEqual({
            sources: [
                { loader: 'ue4ss', from: 'github.com/UE4SS-RE/RE-UE4SS', direct: false, checked: false },
                // A direct link is shown whole: its host alone says nothing about whose file it is.
                { loader: 'ue4ss', from: 'files.example.com/x/UE4SS.zip?token=secret', direct: true, checked: true },
                { loader: 'dna', from: 'nexusmods.com/site/mods/42', direct: false, checked: false },
                { loader: 'dna', from: 'parts.example.com/p.zip', direct: true, checked: false },
            ],
            patches: [
                { path: 'Foo/Binaries/Win64/Mods/a.lua', from: 'raw.example.org/a.lua', checked: false },
                { path: 'Foo.exe', from: 'evil.example.net/Foo.exe', checked: true },
            ],
            settings: [],
            launches: [
                { exe: 'Foo.exe', storeAppId: null, pathPattern: null },
                { exe: 'FooServer.exe', storeAppId: null, pathPattern: null },
            ],
        });
        expect(configDownloads({ name: 'Bare', variants: { game: { platforms: { steam: { projectRoot: 'B', exe: 'B' } } } } })).toEqual({
            sources: [],
            patches: [],
            settings: [],
            launches: [{ exe: 'B.exe', storeAppId: null, pathPattern: null }],
        });
    });
});
