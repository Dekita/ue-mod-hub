import { existsSync, mkdirSync, readFileSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTempDir, writeTree } from '../testing/fake-core';
import { loadGameCatalog, seedUserConfigsDir, summarizeProblems } from './loader';
import type { LoadedCatalog } from './loader';

let temp: { dir: string; cleanup: () => void };
let builtinRoot: string;
let userRoot: string;

beforeEach(() => {
    temp = makeTempDir('catalog');
    builtinRoot = join(temp.dir, 'builtin');
    userRoot = join(temp.dir, 'user');
    mkdirSync(builtinRoot, { recursive: true });
    mkdirSync(userRoot, { recursive: true });
});
afterEach(() => temp.cleanup());

const config = (overrides: Record<string, unknown> = {}) =>
    JSON.stringify({
        $schema: '../game.schema.json',
        name: 'Foo Game',
        nexusSlug: 'foogame',
        variants: { game: { platforms: { steam: { appId: '123', projectRoot: 'Foo', exe: 'Foo' } } } },
        ...overrides,
    });

const load = (): LoadedCatalog => loadGameCatalog({ builtinRoot, userRoot });
const game = (catalog: LoadedCatalog, key: string) => catalog.games.find((g) => g.key === key);

describe('loadGameCatalog', () => {
    it('loads a game, discovers its art and builds art urls with the mtime', () => {
        writeTree(join(builtinRoot, 'foo'), { 'game.json': config({ description: ' Hi ' }), 'card.webp': 'c', 'bg2.webp': 'b', 'bg10.png': 'b', 'bg1.jpg': 'b', 'notes.txt': '' });
        const catalog = load();
        expect(catalog.problems).toEqual([]);
        const foo = game(catalog, 'foo')!;
        expect(foo).toMatchObject({ key: 'foo', name: 'Foo Game', nexusSlug: 'foogame', description: 'Hi', source: 'builtin', defaultThemeId: null, themeVars: null });
        expect(foo.variants.game!.platforms.steam).toEqual({ appId: '123', projectRoot: 'Foo', exe: 'Foo' });
        expect(foo.art.card).toMatch(/^app:\/\/game-art\/foo\/card\.webp\?v=\d+$/);
        expect(foo.art.backgrounds.map((u) => u.split('?')[0])).toEqual(['app://game-art/foo/bg1.jpg', 'app://game-art/foo/bg2.webp', 'app://game-art/foo/bg10.png']);
        expect([...catalog.files.get('foo')!.keys()].sort()).toEqual(['bg1.jpg', 'bg10.png', 'bg2.webp', 'card.webp']);
        expect(catalog.files.get('foo')!.get('bg1.jpg')!.contentType).toBe('image/jpeg');
    });

    it('converts loader specs with defaults, in file order, without disabled ones', () => {
        const modloaders = {
            dna: { sources: [{ type: 'nexus', game: 'site', modId: 7 }] },
            ue4ss: { required: true, source: { type: 'github', repo: 'UE4SS-RE/RE-UE4SS', tag: 'v3.0.1' } },
        };
        writeTree(join(builtinRoot, 'foo'), { 'game.json': config({ variants: { game: { platforms: { xbox: { projectRoot: 'Foo', exe: 'gamelaunchhelper' } }, modloaders } } }) });
        writeTree(join(builtinRoot, 'bar'), {
            'game.json': config({ variants: { game: { platforms: { steam: { projectRoot: 'Bar', exe: 'Bar' } }, modloaders: { ...modloaders, dna: { ...modloaders.dna, enabled: false } } } } }),
        });
        const catalog = load();
        expect(catalog.problems).toEqual([]);
        expect(game(catalog, 'foo')!.variants.game).toEqual({
            platforms: { xbox: { appId: null, projectRoot: 'Foo', exe: 'gamelaunchhelper' } },
            modloaders: [
                { kind: 'dna', required: false, sources: [{ type: 'nexus', game: 'site', modId: 7 }], patches: {}, settings: {} },
                { kind: 'ue4ss', required: true, sources: [{ type: 'github', repo: 'UE4SS-RE/RE-UE4SS', tag: 'v3.0.1' }], patches: {}, settings: {} },
            ],
        });
        expect(game(catalog, 'bar')!.variants.game!.modloaders.map((s) => s.kind)).toEqual(['ue4ss']);
    });

    it('rejects unknown fields and bad values with messages naming the file and field', () => {
        writeTree(join(userRoot, 'typo'), { 'game.json': config({ nmae: 'x', variants: { game: { platforms: { steam: { projectRoot: 'A', exe: 'A.exe', colour: 1 } } } } }) });
        writeTree(join(userRoot, 'broken'), { 'game.json': '{ "name": ' });
        writeTree(join(userRoot, 'nosource'), { 'game.json': config({ variants: { game: { platforms: { steam: { projectRoot: 'A', exe: 'A' } }, modloaders: { ue4ss: { required: false } } } } }) });
        writeTree(join(userRoot, 'http'), {
            'game.json': config({
                variants: {
                    game: {
                        platforms: { steam: { projectRoot: 'A', exe: 'A' } },
                        modloaders: { ue4ss: { source: { type: 'github', repo: 'a/b' }, patches: { '../x.lua': 'https://e.com/x', 'ok.lua': 'http://e.com/x' } } },
                    },
                },
            }),
        });
        const catalog = load();
        expect(catalog.games).toEqual([]);
        const messages = catalog.problems.map((p) => p.message).join('\n');
        expect(messages).toContain('typo/game.json: ');
        expect(messages).toContain('(top level): unknown field "nmae"');
        expect(messages).toContain('variants.game.platforms.steam: unknown field "colour"');
        expect(messages).toContain('variants.game.platforms.steam.exe: leave out the ".exe" extension');
        expect(messages).toMatch(/broken\/game\.json: is not valid JSON/);
        expect(messages).toContain('nosource/game.json: variants.game.modloaders.ue4ss.source: needs a source (or a sources list)');
        expect(messages).toContain('must be an https:// link');
        expect(messages).toContain('variants.game.modloaders.ue4ss.patches.../x.lua: patch paths must be relative to the install folder');
        expect(catalog.problems.find((p) => p.gameKey === 'broken')!.file).toBe(join(userRoot, 'broken', 'game.json'));
        expect(summarizeProblems(catalog.problems, 2)).toMatch(/^Some game configs have problems: .* \(and \d+ more, see the app log\)$/);
    });

    it('rejects bad folder names and file names that leave the folder', () => {
        writeTree(join(userRoot, 'Bad Key'), { 'game.json': config() });
        writeTree(join(userRoot, 'escape'), { 'game.json': config({ art: { card: '../builtin/x.webp' } }) });
        writeTree(join(userRoot, 'sub'), { 'game.json': config({ theme: 'theme.css' }) });
        writeTree(join(userRoot, 'exe'), { 'game.json': config({ art: { card: 'card.exe' } }) });
        const catalog = load();
        expect(catalog.games).toEqual([]);
        const messages = catalog.problems.map((p) => p.message).join('\n');
        expect(messages).toContain('folder name "Bad Key" is not a valid game key');
        expect(messages).toContain('escape/game.json: art.card: must be a plain webp/png/jpg/jpeg file name');
        expect(messages).toContain('sub/game.json: (top level): unknown field "theme"');
        expect(messages).toContain('exe/game.json: art.card:');
    });

    it('limits backgrounds and image sizes', () => {
        const many = Array.from({ length: 10 }, (_, i) => `bg${i + 1}.webp`);
        writeTree(join(userRoot, 'many'), { 'game.json': config({ art: { backgrounds: many } }) });
        writeTree(join(userRoot, 'auto'), { 'game.json': config(), ...Object.fromEntries(many.map((n) => [n, 'x'])), 'card.png': 'x' });
        const catalog = load();
        expect(catalog.problems.map((p) => p.message).join('\n')).toContain('many/game.json: art.backgrounds: at most 9 backgrounds');
        const auto = game(catalog, 'auto')!;
        expect(auto.art.backgrounds).toHaveLength(9);
        expect(auto.source).toBe('user');

        truncateSync(join(userRoot, 'auto', 'card.png'), 13 * 1024 * 1024);
        const big = load();
        expect(game(big, 'auto')!.art.card).toBeNull();
        expect(big.files.get('auto')!.has('card.png')).toBe(false);
        expect(big.problems.map((p) => p.message).join('\n')).toContain('image "card.png" is larger than 12 MB');
    });

    it('reports missing referenced files but still loads the game', () => {
        writeTree(join(userRoot, 'foo'), { 'game.json': config({ art: { card: 'card.webp', backgrounds: ['bg1.webp'] } }) });
        const catalog = load();
        expect(game(catalog, 'foo')).toMatchObject({ art: { card: null, backgrounds: [] }, themeVars: null });
        const messages = catalog.problems.map((p) => p.message);
        expect(messages).toEqual(['foo: image "card.webp" was not found', 'foo: image "bg1.webp" was not found']);
    });

    it('a user game.json replaces the built-in definition, with art and theme falling back file by file', () => {
        writeTree(join(builtinRoot, 'foo'), {
            'game.json': config({ name: 'Built-in', defaultTheme: 'pals', art: { card: 'card.webp', backgrounds: ['bg1.webp', 'bg2.webp'] } }),
            'card.webp': 'builtin',
            'bg1.webp': 'builtin',
            'bg2.webp': 'builtin',
            'theme.css': ':root { --dek-body-color: #111111; }',
        });
        writeTree(join(userRoot, 'foo'), { 'game.json': config({ name: 'Mine', art: { card: 'card.webp', backgrounds: ['bg1.webp', 'bg2.webp'] } }), 'bg2.webp': 'user' });
        const catalog = load();
        expect(catalog.problems).toEqual([]);
        const foo = game(catalog, 'foo')!;
        expect(foo).toMatchObject({ name: 'Mine', source: 'user', defaultThemeId: null, themeVars: { '--dek-body-color': '#111111' } });
        const files = catalog.files.get('foo')!;
        expect(files.get('card.webp')!.path).toBe(join(builtinRoot, 'foo', 'card.webp'));
        expect(files.get('bg1.webp')!.path).toBe(join(builtinRoot, 'foo', 'bg1.webp'));
        expect(files.get('bg2.webp')!.path).toBe(join(userRoot, 'foo', 'bg2.webp'));
    });

    it('a user folder without game.json overrides only the art and theme', () => {
        writeTree(join(builtinRoot, 'foo'), {
            'game.json': config({ name: 'Built-in', art: { card: 'card.webp', backgrounds: ['bg1.webp', 'bg2.webp'] } }),
            'card.webp': 'builtin',
            'bg1.webp': 'builtin',
            'bg2.webp': 'builtin',
        });
        writeTree(join(userRoot, 'foo'), { 'card.png': 'user', 'bg-mine.jpg': 'user', 'theme.css': ':root { --dek-text-color: #fff; }' });
        const catalog = load();
        expect(catalog.problems).toEqual([]);
        const foo = game(catalog, 'foo')!;
        expect(foo).toMatchObject({ name: 'Built-in', source: 'builtin', themeVars: { '--dek-text-color': '#fff' } });
        expect(foo.art.card).toMatch(/\/foo\/card\.png\?v=/);
        expect(foo.art.backgrounds.map((u) => u.split('?')[0])).toEqual(['app://game-art/foo/bg-mine.jpg']);
    });

    it('a broken user game.json keeps the built-in definition and says so', () => {
        writeTree(join(builtinRoot, 'foo'), { 'game.json': config({ name: 'Built-in' }) });
        writeTree(join(userRoot, 'foo'), { 'game.json': config({ name: '' }) });
        const catalog = load();
        expect(game(catalog, 'foo')).toMatchObject({ name: 'Built-in', source: 'builtin' });
        expect(catalog.problems.map((p) => p.message)).toEqual([
            expect.stringContaining('foo/game.json: name:'),
            'foo: using the built-in config until your game.json is fixed',
        ]);
    });

    it('a user folder with only art and no built-in game is reported, not loaded', () => {
        writeTree(join(userRoot, 'lonely'), { 'card.webp': 'x' });
        const catalog = load();
        expect(catalog.games).toEqual([]);
        expect(catalog.problems.map((p) => p.message)).toEqual(['lonely: the folder has no game.json, so it is not a game']);
    });

    it('tolerates a missing user folder and sorts games by name', () => {
        writeTree(join(builtinRoot, 'b'), { 'game.json': config({ name: 'beta' }) });
        writeTree(join(builtinRoot, 'a'), { 'game.json': config({ name: 'Zeta' }) });
        const catalog = loadGameCatalog({ builtinRoot, userRoot: join(temp.dir, 'missing') });
        expect(catalog.problems).toEqual([]);
        expect(catalog.games.map((g) => g.name)).toEqual(['beta', 'Zeta']);
    });
});

describe('seedUserConfigsDir', () => {
    it('creates the folder and keeps the README and schema copies current', () => {
        writeFileSync(join(builtinRoot, 'README.md'), 'v1');
        writeFileSync(join(builtinRoot, 'game.schema.json'), '{}');
        const target = join(temp.dir, 'fresh', 'games');
        seedUserConfigsDir(builtinRoot, target);
        expect(readFileSync(join(target, 'README.md'), 'utf8')).toBe('v1');
        writeFileSync(join(builtinRoot, 'README.md'), 'v2');
        seedUserConfigsDir(builtinRoot, target);
        expect(readFileSync(join(target, 'README.md'), 'utf8')).toBe('v2');
        expect(existsSync(join(target, 'game.schema.json'))).toBe(true);
        expect(() => seedUserConfigsDir(join(temp.dir, 'nope'), target)).not.toThrow();
    });
});
