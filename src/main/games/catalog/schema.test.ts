/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/catalog/schema.test.ts
* 
* Tests for the game.json schema validation and its reported problems.
* 
*/
import { describe, expect, it } from 'vitest';
import { GAME_KEY_PATTERN, describeIssues, gameConfigSchema, leavesGameFolder, patchPathProblem, toVariants } from './schema';

const base = (modloaders: unknown, extra: Record<string, unknown> = {}) => ({
    name: 'Foo',
    variants: { game: { platforms: { steam: { projectRoot: 'Foo', exe: 'Foo' } }, modloaders } },
    ...extra,
});

function problems(config: unknown): string[] {
    const parsed = gameConfigSchema.safeParse(config);
    return parsed.success ? [] : describeIssues(parsed.error);
}

describe('platform targets', () => {
    const withRoot = (projectRoot: string) => ({ name: 'Foo', variants: { game: { platforms: { steam: { projectRoot, exe: 'Foo' } } } } });

    it.each(['.', '..', '...', '.. ', ' ..', 'Pal.', 'Pal ', 'Pal/Sub', 'Pal\\Sub', '../Pal', 'C:Pal'])('refuses the project folder %j', (projectRoot) => {
        expect(problems(withRoot(projectRoot)).join('\n')).toContain('variants.game.platforms.steam.projectRoot: must be');
    });

    it.each(['Pal', 'FF7 Rebirth', 'Game.Project', '.hidden', 'Über-Spiel'])('accepts the project folder %j', (projectRoot) => {
        expect(problems(withRoot(projectRoot))).toEqual([]);
    });
});

describe('modloaders config', () => {
    it('accepts one source or an ordered list, with UE4SS options', () => {
        const config = base({
            dna: { required: true, sources: [{ type: 'nexus', game: 'site', modId: 42 }, { type: 'github', repo: 'owner/dna' }] },
            ue4ss: { source: { type: 'url', url: 'https://example.com/UE4SS.zip', version: '3.1' }, stripArchiveRoot: true, settings: { 'General.X': 1 } },
        });
        const parsed = gameConfigSchema.parse(config);
        // Loaders keep the order the file lists them in, not the schema's.
        expect(toVariants(parsed, config).game!.modloaders).toEqual([
            {
                kind: 'dna',
                required: true,
                sources: [
                    { type: 'nexus', game: 'site', modId: 42 },
                    { type: 'github', repo: 'owner/dna' },
                ],
                patches: {},
                settings: {},
            },
            {
                kind: 'ue4ss',
                required: false,
                sources: [{ type: 'url', url: 'https://example.com/UE4SS.zip', version: '3.1' }],
                stripArchiveRoot: true,
                patches: {},
                settings: { 'General.X': 1 },
            },
        ]);
    });

    it('still accepts plain patch links and url sources, and takes an optional SHA-256 on both', () => {
        const HASH = 'AB'.repeat(32);
        // The form every existing config uses.
        const plain = base({ ue4ss: { source: { type: 'url', url: 'https://example.com/UE4SS.zip' }, patches: { 'Foo/Binaries/Win64/a.lua': 'https://example.com/a.lua' } } });
        expect(toVariants(gameConfigSchema.parse(plain), plain).game!.modloaders).toEqual([
            { kind: 'ue4ss', required: false, sources: [{ type: 'url', url: 'https://example.com/UE4SS.zip' }], patches: { 'Foo/Binaries/Win64/a.lua': 'https://example.com/a.lua' }, settings: {} },
        ]);
        // With hashes: on the source, and on a patch written as an object (with or without one).
        const hashed = base({
            ue4ss: {
                source: { type: 'url', url: 'https://example.com/UE4SS.zip', sha256: HASH },
                patches: { 'a.lua': { url: 'https://example.com/a.lua', sha256: HASH }, 'b.lua': { url: 'https://example.com/b.lua' }, 'c.lua': 'https://example.com/c.lua' },
            },
        });
        expect(toVariants(gameConfigSchema.parse(hashed), hashed).game!.modloaders).toEqual([
            {
                kind: 'ue4ss',
                required: false,
                sources: [{ type: 'url', url: 'https://example.com/UE4SS.zip', sha256: HASH.toLowerCase() }],
                patches: { 'a.lua': 'https://example.com/a.lua', 'b.lua': 'https://example.com/b.lua', 'c.lua': 'https://example.com/c.lua' },
                patchHashes: { 'a.lua': HASH.toLowerCase() },
                settings: {},
            },
        ]);
        expect(problems(base({ ue4ss: { source: { type: 'url', url: 'https://example.com/UE4SS.zip', sha256: 'abc' } } }))).toEqual([
            'variants.game.modloaders.ue4ss.source.sha256: must be a SHA-256: 64 hex characters',
        ]);
        expect(problems(base({ ue4ss: { source: { type: 'github', repo: 'o/r' }, patches: { 'a.lua': { url: 'http://example.com/a.lua' } } } }))).toHaveLength(1);
        expect(problems(base({ ue4ss: { source: { type: 'github', repo: 'o/r' }, patches: { 'a.lua': { url: 'https://example.com/a.lua', sha1: 'x' } } } }))).toHaveLength(1);
        // Only a fixed link can be pinned to a hash: a GitHub or Nexus source names a release, not a file.
        expect(problems(base({ ue4ss: { source: { type: 'github', repo: 'o/r', sha256: HASH } } }))).toHaveLength(1);
    });

    it('keeps loaders with enabled: false out of the offered list, as hidden ones', () => {
        const config = base({ ue4ss: { enabled: true, source: { type: 'github', repo: 'a/b' } }, dna: { enabled: false, source: { type: 'github', repo: 'a/c' } } });
        const variant = toVariants(gameConfigSchema.parse(config), config).game!;
        expect(variant.modloaders.map((s) => s.kind)).toEqual(['ue4ss']);
        expect(variant.hiddenModloaders?.map((s) => s.kind)).toEqual(['dna']);
        expect(toVariants(gameConfigSchema.parse(base(undefined))).game!).toEqual({ platforms: expect.anything(), modloaders: [] });
    });

    it('reads loader parts, with detect paths in forward slashes', () => {
        const config = base({
            dna: {
                source: { type: 'nexus', game: 'site', modId: 1 },
                parts: [{ id: 'profile', name: 'Profile', source: { type: 'nexus', game: 'stellarblade', modId: 2 }, detect: 'DNA\\Profiles\\SB.*.json' }],
            },
        });
        expect(toVariants(gameConfigSchema.parse(config), config).game!.modloaders[0]?.parts).toEqual([
            { id: 'profile', name: 'Profile', sources: [{ type: 'nexus', game: 'stellarblade', modId: 2 }], detect: 'DNA/Profiles/SB.*.json' },
        ]);
    });

    it.each([
        [{ dna: { source: { type: 'url', url: 'https://a/b.zip' }, parts: [{ id: 'Bad Id', name: 'x', source: { type: 'url', url: 'https://a/c.zip' } }] } }, 'must be a short lowercase id'],
        [{ dna: { source: { type: 'url', url: 'https://a/b.zip' }, parts: [{ id: 'p', name: 'x' }] } }, 'needs a source (or a sources list)'],
        [{ dna: { source: { type: 'url', url: 'https://a/b.zip' }, parts: [{ id: 'p', name: 'x', source: { type: 'url', url: 'https://a/c.zip' }, detect: '../x.json' }] } }, 'must be relative to the project folder'],
        [{ dna: { source: { type: 'url', url: 'https://a/b.zip' }, parts: [{ id: 'p', name: 'x', source: { type: 'url', url: 'https://a/c.zip' }, detect: 'DNA/*/x.json' }] } }, 'only allowed in the file name'],
        [
            { dna: { source: { type: 'url', url: 'https://a/b.zip' }, parts: [{ id: 'p', name: 'x', source: { type: 'url', url: 'https://a/c.zip' } }, { id: 'p', name: 'y', source: { type: 'url', url: 'https://a/d.zip' } }] } },
            'part ids must be unique',
        ],
    ])('rejects a bad loader part %#', (modloaders, message) => {
        const result = gameConfigSchema.safeParse(base(modloaders));
        expect(result.success).toBe(false);
        expect(JSON.stringify(result.error?.issues)).toContain(message);
    });

    it.each([
        [{ ue4ss: { required: true } }, 'variants.game.modloaders.ue4ss.source: needs a source (or a sources list)'],
        [{ ue4ss: { source: { type: 'url', url: 'https://a/b.zip' }, sources: [{ type: 'url', url: 'https://a/b.zip' }] } }, 'use either source or sources, not both'],
        [{ ue4ss: { sources: [] } }, 'variants.game.modloaders.ue4ss.sources: needs at least one source'],
        [{ ue4ss: { source: { type: 'gitlab', repo: 'a/b' } } }, 'variants.game.modloaders.ue4ss.source.type: must be "github", "nexus" or "url"'],
        [{ ue4ss: { source: { type: 'github', repo: 'just-a-name' } } }, 'source.repo: must be "owner/name"'],
        [{ ue4ss: { source: { type: 'github', repo: 'a/b', asset: '([' } } }, 'source.asset: is not a pattern the app can use: it has a "[" without a "]"'],
        [{ ue4ss: { source: { type: 'github', repo: 'a/b', asset: '^(a+)\\1$' } } }, 'source.asset: is not a pattern the app can use: it uses a back-reference'],
        [{ ue4ss: { source: { type: 'github', repo: 'a/b', asset: '^UE4SS(?=_v3)' } } }, 'source.asset: is not a pattern the app can use: it uses look-ahead'],
        [{ ue4ss: { source: { type: 'github', repo: 'a/b', asset: '((a{30}){30}){30}' } } }, 'source.asset: is not a pattern the app can use: it is too complex'],
        [{ ue4ss: { source: { type: 'github', repo: 'a/b', asset: `^${'x'.repeat(250)}$` } } }, 'source.asset: must be at most 200 characters'],
        [{ ue4ss: { source: { type: 'url', url: 'http://a/b.zip' } } }, 'source.url: must be an https:// link'],
        [{ ue4ss: { source: { type: 'nexus', game: 'Not A Slug', modId: 1 } } }, 'source.game: must be a Nexus Mods game domain'],
        [{ ue4ss: { source: { type: 'nexus', game: 'site', modId: 0 } } }, 'source.modId:'],
        [{ ue4ss: { source: { type: 'github', repo: 'a/b', extra: 1 } } }, 'variants.game.modloaders.ue4ss.source: unknown field "extra"'],
        [{ dna: { source: { type: 'github', repo: 'a/b' }, settings: {} } }, 'variants.game.modloaders.dna: unknown field "settings"'],
        [{ ue4sss: {} }, 'variants.game.modloaders: unknown field "ue4sss"'],
        [{ ue4ss: { source: { type: 'url', url: 'https://a/b.zip' }, patches: { 'x.lua': 'http://e.com/x' } } }, 'must be an https:// link'],
        [{ ue4ss: { source: { type: 'url', url: 'https://a/b.zip' }, patches: { '../x.lua': 'https://e.com/x' } } }, 'patch paths must be relative to the install folder'],
    ])('rejects %j', (modloaders, message) => {
        expect(problems(base(modloaders)).join('\n')).toContain(message);
    });

    it.each(['C:\\Mods', 'c:/Mods', 'D:Mods', '\\\\server\\share\\Mods', '/Mods', '\\Mods', '..', '../Mods', 'Mods\\..\\..\\Other', 'Mods/ ../x', ' "C:\\Mods"', '" C:\\Mods"', '"\' /Mods\'"'])(
        'refuses a UE4SS setting that points outside the game folder: %s',
        (value) => {
            const config = base({ ue4ss: { source: { type: 'url', url: 'https://a/b.zip' }, settings: { 'Overrides.ModsFolderPath': value } } });
            expect(problems(config).join('\n')).toContain('settings.Overrides.ModsFolderPath: must not be a path outside the game folder');
        },
    );

    it('accepts UE4SS settings that are plain values or folders inside the game, and refuses a value of several lines', () => {
        const settings = { 'Overrides.ModsFolderPath': 'Mods2/Sub', 'General.GraphicsAPI': 'opengl', 'General.MaxMemoryUsageDuringAssetLoading': 85, 'Debug.ConsoleEnabled': false, 'General.Version': '3..1' };
        expect(problems(base({ ue4ss: { source: { type: 'url', url: 'https://a/b.zip' }, settings } }))).toEqual([]);
        const twoLines = base({ ue4ss: { source: { type: 'url', url: 'https://a/b.zip' }, settings: { 'General.X': 'a\n[Overrides]' } } });
        expect(problems(twoLines).join('\n')).toContain('must be one line of plain text');
    });

    it('no longer accepts the old modloader block, hidden or theme', () => {
        const old = { name: 'Foo', hidden: true, theme: 'theme.css', variants: { game: { platforms: { steam: { projectRoot: 'Foo', exe: 'Foo' } }, modloader: { channel: 'stable' } } } };
        expect(problems(old).sort()).toEqual(['(top level): unknown fields "hidden", "theme"', 'variants.game: unknown field "modloader"']);
    });
});

describe('what a config can not name', () => {
    const withPatch = (path: string) => base({ ue4ss: { source: { type: 'url', url: 'https://a/b.zip' }, patches: { [path]: 'https://e.com/x' } } });

    it.each([
        'uemodhub.modloader.json',
        'uemodhub.json',
        'uemodhub.journal.json',
        'UEModHub.JSON',
        './uemodhub.json',
        '.\\uemodhub.modloader.json',
        'uemodhub.json.',
        'uemodhub.json ',
        'uemodhub.json. .',
        'x/../uemodhub.json',
        'uemodhub.json.123.abcd.tmp',
        'uemodhub.backup/ue4ss/Pal/Binaries/Win64/dwmapi.dll',
        'uemodhub.backup\\ue4ss\\x.dll',
        'uemodhub-backups/nexus-1/Pal/x.pak',
        'UEMODHUB.BACKUP./x',
        'palhub.config.json',
        'palhub.config.json.imported',
        'uemodhub.json::$DATA',
        'Pal/x.lua:stream',
        '.',
        './',
    ])('refuses the patch target %j', (path) => {
        expect(patchPathProblem(path)).not.toBeNull();
        expect(problems(withPatch(path)).join('\n')).toContain('patch paths must');
    });

    it.each(['Pal/Binaries/Win64/Mods/x.lua', 'Pal\\Binaries\\Win64\\x.lua', 'uemodhub-notes.txt', 'Pal/uemodhub.json', 'my.uemodhub.json'])('accepts the patch target %j', (path) => {
        expect(patchPathProblem(path)).toBeNull();
        expect(problems(withPatch(path))).toEqual([]);
    });

    it('refuses a pathPattern that is not a pattern the app can run, and takes the usual ones', () => {
        const withPattern = (pathPattern: string) => ({ name: 'Foo', variants: { game: { platforms: { steam: { projectRoot: 'Foo', exe: 'Foo', pathPattern } } } } });
        for (const pathPattern of ['/StellarBladeDemo', '^(.*?,?){18}#', 'common/[^/]+ Demo$', '(?:Demo|Trial)$']) expect(problems(withPattern(pathPattern))).toEqual([]);
        for (const pathPattern of ['(a)\\1', '(?<=x)Demo', '\\bDemo','Demo(', '((.{30}){30}){30}']) {
            expect(problems(withPattern(pathPattern)).join('\n')).toContain('variants.game.platforms.steam.pathPattern: is not a pattern the app can use');
        }
    });

    it('never takes a Windows device name for a game key', () => {
        for (const key of ['con', 'prn', 'aux', 'nul', 'com1', 'com9', 'lpt1', 'lpt0']) expect(GAME_KEY_PATTERN.test(key), key).toBe(false);
        for (const key of ['console', 'nul-game', 'com10', 'aux2', 'palworld', 'a']) expect(GAME_KEY_PATTERN.test(key), key).toBe(true);
    });

    it('sees a path outside the game folder behind quotes and spaces in any order', () => {
        for (const value of ['" C:\\x"', '\' "C:\\x"', ' " \' /x', '"\t..\\x"', '"Mods/.."']) expect(leavesGameFolder(value), value).toBe(true);
        for (const value of ['"Mods"', ' Mods/Sub ', '3..1', '']) expect(leavesGameFolder(value), value).toBe(false);
    });
});
