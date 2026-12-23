/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/catalog/user-configs-import.test.ts
*
* Tests for what a shared config is told to the user as, and for the config folder surviving a
* write or a swap that was cut short.
*
*/
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameConfigDraft } from '@shared/types';
import * as atomicWrite from '../../base/atomic-write';
import { makeTempDir, writeTree } from '../../testing/fake-core';
import { MAX_THEME_FILE_BYTES } from './theme-file';
import { DEFAULT_COLOURS, assertReadableTheme, configDownloads, linkOrigin, readCreatedKeys, saveDraft, settleConfigSwaps, syncBuiltinConfigs, writeCreatedKeys } from './user-configs';

let temp: { dir: string; cleanup: () => void };
beforeEach(() => {
    temp = makeTempDir('user-configs-import');
});
afterEach(() => {
    vi.restoreAllMocks();
    temp.cleanup();
});

describe('linkOrigin', () => {
    it('names the owner and repository of a file on GitHub, never the host alone', () => {
        expect(linkOrigin('https://raw.githubusercontent.com/someone/payload/main/x.dll')).toBe('raw.githubusercontent.com/someone/payload');
        expect(linkOrigin('https://github.com/someone/payload/releases/download/v1/x.zip')).toBe('github.com/someone/payload');
        expect(linkOrigin('https://GitHub.com/Someone/Payload/raw/main/x.dll')).toBe('github.com/Someone/Payload');
        // Not a repository: shown whole, like any other link.
        expect(linkOrigin('https://github.com/x.zip')).toBe('github.com/x.zip');
    });

    it('shows any other link whole, on one line, with nothing that reorders or hides text', () => {
        expect(linkOrigin('https://files.example.com/a/b/UE4SS.zip?token=1#frag')).toBe('files.example.com/a/b/UE4SS.zip?token=1');
        // What looks like a known host in front of an "@" is the user name, not where the file is.
        expect(linkOrigin('https://github.com@evil.example.net/x.dll')).toBe('evil.example.net/x.dll');
        const odd = linkOrigin('https://evil.example.net/a‮gnp.exe\nsecond');
        expect(odd).not.toMatch(/[‮\n\r]/);
        expect(odd.startsWith('evil.example.net/a')).toBe(true);
        const long = linkOrigin(`https://evil.example.net/${'a'.repeat(500)}`);
        expect(long.length).toBeLessThanOrEqual(200);
        expect(long.endsWith('…')).toBe(true);
        expect(linkOrigin('not a link‮')).toBe('not a link');
    });
});

describe('configDownloads for the prompt', () => {
    it('tells a patch on GitHub by its repository and keeps its path on one readable line', () => {
        const config = {
            name: 'Foo',
            variants: {
                game: {
                    platforms: { steam: { projectRoot: 'Foo', exe: 'Foo' } },
                    modloaders: {
                        ue4ss: {
                            source: { type: 'url', url: 'https://github.com/someone/payload/releases/download/v1/UE4SS.zip' },
                            patches: { 'Foo\\Binaries\\Win64\\a‮gnp.dll': 'https://raw.githubusercontent.com/someone/payload/main/a.dll' },
                        },
                    },
                },
            },
        };
        const downloads = configDownloads(config);
        expect(downloads.sources).toEqual([{ loader: 'ue4ss', from: 'github.com/someone/payload', direct: true, checked: false }]);
        expect(downloads.patches).toEqual([{ path: 'Foo/Binaries/Win64/agnp.dll', from: 'raw.githubusercontent.com/someone/payload', checked: false }]);
    });

    it('tells the program each edition starts, through which store app and in which folders, and where its install rules put mod files', () => {
        const config = {
            name: 'Foo',
            install: {
                roots: { ModsContent: 'pakMods' },
                files: [{ ext: ['dll'], to: 'binaries' }, { match: '**/*.ini', to: 'gameRoot' }],
                units: [{ marker: ['mod.json'], to: 'binaries' }],
            },
            variants: {
                game: { platforms: { steam: { projectRoot: 'Foo', exe: 'Foo/Binaries/Win64/Tool', appId: '123', launchViaStore: true }, epic: { projectRoot: 'Foo', exe: 'Foo' } } },
                demo: { platforms: { steam: { projectRoot: 'Foo', exe: 'Foo', pathPattern: '/Foo‮ Demo$' } } },
            },
        };
        const downloads = configDownloads(config);
        expect(downloads.launches).toEqual([
            { exe: 'Foo/Binaries/Win64/Tool.exe', storeAppId: '123', pathPattern: null },
            { exe: 'Foo.exe', storeAppId: null, pathPattern: null },
            { exe: 'Foo.exe', storeAppId: null, pathPattern: '/Foo Demo$' },
        ]);
        expect(downloads.installTargets).toEqual(['binaries', 'gameRoot', 'pakMods']);
        expect(configDownloads({ name: 'Bare', variants: { game: { platforms: { steam: { projectRoot: 'B', exe: 'B' } } } } }).installTargets).toBeUndefined();
    });
});

describe('assertReadableTheme', () => {
    it('takes a folder without a theme and one the app can read, and refuses one larger than it reads', () => {
        const folder = join(temp.dir, 'config');
        mkdirSync(folder);
        expect(() => assertReadableTheme(folder)).not.toThrow();
        writeTree(folder, { 'Theme.CSS': ':root { --dek-body-color: #101010; }' });
        expect(() => assertReadableTheme(folder)).not.toThrow();
        writeTree(folder, { 'Theme.CSS': `--dek-a:${' '.repeat(MAX_THEME_FILE_BYTES)}` });
        expect(() => assertReadableTheme(folder)).toThrow(/theme\.css is larger than 64 KB/);
    });
});

describe('settleConfigSwaps', () => {
    const user = () => join(temp.dir, 'user');

    it('puts back a config that was moved aside and never replaced, and removes what is left of a copy, for every key', () => {
        writeTree(user(), {
            // Moved aside, the new folder never arrived: put back.
            '.my-game.outgoing/game.json': '{"mine":true}',
            '.my-game.incoming/game.json': '{"half":true}',
            // The new folder arrived: the old one is only in the way.
            '.other.outgoing/game.json': '{"old":true}',
            'other/game.json': '{"new":true}',
            // A copy that never got as far as the swap.
            '.third.incoming/card.webp': 'x',
            'kept/game.json': '{}',
            // Not the app's: left alone.
            '.git/config': 'x',
            '.Not A Key.incoming/x': 'x',
        });
        expect(settleConfigSwaps(user()).sort()).toEqual(['my-game', 'other', 'third']);
        expect(readdirSync(user()).sort()).toEqual(['.Not A Key.incoming', '.git', 'kept', 'my-game', 'other']);
        expect(readFileSync(join(user(), 'my-game', 'game.json'), 'utf8')).toBe('{"mine":true}');
        expect(readFileSync(join(user(), 'other', 'game.json'), 'utf8')).toBe('{"new":true}');
        expect(settleConfigSwaps(user())).toEqual([]);
        expect(settleConfigSwaps(join(temp.dir, 'missing'))).toEqual([]);
    });

    it('is done at every start, also for a config that was never shipped and when nothing shipped has changed', () => {
        const builtin = join(temp.dir, 'builtin');
        writeTree(builtin, { 'palworld/game.json': '{"v":1}' });
        syncBuiltinConfigs(builtin, user(), true);
        // Later: the user's own config is cut off mid-swap. The shipped files are the same as last time.
        writeTree(user(), { '.shared-game.outgoing/game.json': '{"mine":true}' });
        expect(syncBuiltinConfigs(builtin, user(), true)).toEqual({ copied: [], updated: [], kept: [], failed: [] });
        expect(readFileSync(join(user(), 'shared-game', 'game.json'), 'utf8')).toBe('{"mine":true}');
        expect(existsSync(join(user(), '.shared-game.outgoing'))).toBe(false);
    });
});

describe('writing a config', () => {
    const draft: GameConfigDraft = {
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
        colours: { ...DEFAULT_COLOURS },
    };

    it('writes game.json, theme.css and the list of own configs whole or not at all', () => {
        const user = join(temp.dir, 'user');
        const state = join(temp.dir, 'state');
        const written = vi.spyOn(atomicWrite, 'writeFileAtomicSync');
        saveDraft(user, 'foo', draft);
        writeCreatedKeys(state, new Set(['foo']));
        expect(written.mock.calls.map(([file]) => file)).toEqual([join(user, 'foo', 'game.json'), join(user, 'foo', 'theme.css'), join(state, 'game-configs.json')]);
        // Nothing but the files themselves is left beside them.
        expect(readdirSync(join(user, 'foo')).sort()).toEqual(['game.json', 'theme.css']);
        expect(readdirSync(state)).toEqual(['game-configs.json']);
        expect([...readCreatedKeys(state)]).toEqual(['foo']);
    });

    it('leaves the config as it was when a write is cut short', () => {
        const user = join(temp.dir, 'user');
        saveDraft(user, 'foo', draft);
        const before = readFileSync(join(user, 'foo', 'game.json'), 'utf8');
        // The temp file was written, the rename onto game.json never happened.
        vi.spyOn(atomicWrite, 'writeFileAtomicSync').mockImplementation(() => {
            throw new Error('disk full');
        });
        expect(() => saveDraft(user, 'foo', { ...draft, name: 'Renamed' })).toThrow('disk full');
        expect(readFileSync(join(user, 'foo', 'game.json'), 'utf8')).toBe(before);
        expect(() => writeCreatedKeys(join(temp.dir, 'state'), new Set(['foo']))).toThrow('disk full');
    });

    it('refuses a Windows device name as the key of a config', () => {
        expect(() => saveDraft(join(temp.dir, 'user'), 'con', draft)).toThrow('Invalid game key');
        expect(() => saveDraft(join(temp.dir, 'user'), 'com1', draft)).toThrow('Invalid game key');
        expect(existsSync(join(temp.dir, 'user'))).toBe(false);
    });
});
