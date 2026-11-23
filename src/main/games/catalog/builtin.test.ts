/** Sanity checks on the shipped game configs in resources/games (replaces the old hard-coded catalog tests). */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILTIN_GAMES_DIR } from '../testing/builtin-catalog';
import { loadGameCatalog } from './loader';
import { GAME_KEY_PATTERN, gameConfigSchema } from './schema';

const loaded = loadGameCatalog({ builtinRoot: BUILTIN_GAMES_DIR, userRoot: null });
const catalog = loaded.games;

/** Theme ids, read as text so main never imports renderer code. */
function rendererThemeIds(): Set<string> {
    const source = readFileSync(join(process.cwd(), 'src', 'renderer', 'src', 'theme', 'themes.generated.ts'), 'utf8');
    return new Set([...source.matchAll(/"id":\s*"([^"]+)"/g)].map((m) => m[1]!));
}

describe('built-in game configs', () => {
    it('all load without problems', () => {
        expect(loaded.problems).toEqual([]);
        expect(catalog).toHaveLength(12);
        expect(catalog.every((g) => g.source === 'builtin')).toBe(true);
    });

    it('has unique keys made of id-safe characters', () => {
        const keys = catalog.map((g) => g.key);
        expect(new Set(keys).size).toBe(keys.length);
        for (const key of keys) expect(key).toMatch(GAME_KEY_PATTERN);
    });

    it('gives every target a project root and exe, and valid patterns', () => {
        for (const game of catalog) {
            for (const variant of Object.values(game.variants)) {
                const targets = Object.values(variant.platforms);
                expect(targets.length).toBeGreaterThan(0);
                for (const target of targets) {
                    expect(target.projectRoot).toBeTruthy();
                    expect(target.exe).toBeTruthy();
                    expect(target.exe.toLowerCase().endsWith('.exe')).toBe(false);
                    if (target.appId !== null) expect(target.appId).toMatch(/^\d+$/);
                    if (target.pathPattern) expect(() => new RegExp(target.pathPattern!)).not.toThrow();
                    if (target.launchViaStore) expect(target.appId).toBeTruthy();
                }
            }
        }
    });

    it('only uses https for modloader downloads and patches, with patch paths inside the game', () => {
        for (const game of catalog) {
            for (const variant of Object.values(game.variants)) {
                const spec = variant.modloader;
                if (!spec) continue;
                if (spec.channel === 'stable') expect(spec.version).toMatch(/^v\d/);
                if (spec.channel === 'custom') expect(spec.url).toMatch(/^https:\/\//);
                for (const [path, url] of Object.entries(spec.patches)) {
                    expect(url).toMatch(/^https:\/\//);
                    expect(path).not.toMatch(/^[\\/]|^[a-z]:|\.\./i);
                }
                for (const key of Object.keys(spec.settings)) expect(key).toMatch(/^[\w ]+\.[\w ]+$/);
            }
        }
    });

    it('never launches a server variant through the store', () => {
        for (const game of catalog) {
            for (const target of Object.values(game.variants.server?.platforms ?? {})) expect(target.launchViaStore).toBeFalsy();
        }
    });

    it('references only files that exist, and every game has art and a description', () => {
        for (const game of catalog) {
            const dir = join(BUILTIN_GAMES_DIR, game.key);
            const config = gameConfigSchema.parse(JSON.parse(readFileSync(join(dir, 'game.json'), 'utf8')));
            for (const name of [config.art?.card, ...(config.art?.backgrounds ?? []), config.theme]) {
                if (name) expect(existsSync(join(dir, name)), `${game.key}/${name}`).toBe(true);
            }
            expect(game.art.card, game.key).toMatch(new RegExp(`^app://game-art/${game.key}/card\\.webp\\?v=\\d+$`));
            expect(game.description, game.key).toBeTruthy();
            expect(loaded.files.get(game.key)?.size).toBe((game.art.card ? 1 : 0) + game.art.backgrounds.length);
        }
    });

    it('uses only theme ids that exist in the renderer', () => {
        const ids = rendererThemeIds();
        expect(ids.size).toBeGreaterThan(10);
        for (const game of catalog) {
            expect(game.defaultThemeId, game.key).not.toBeNull();
            expect(ids.has(game.defaultThemeId!), `${game.key}: ${game.defaultThemeId}`).toBe(true);
        }
    });

    it('ships no stray files in the game folders', () => {
        for (const game of catalog) {
            for (const name of readdirSync(join(BUILTIN_GAMES_DIR, game.key))) {
                expect(name, `${game.key}/${name}`).toMatch(/^(game\.json|theme\.css|card\.webp|bg\d+\.webp)$/);
            }
        }
    });

    it('keeps game.schema.json in step with the zod schema', () => {
        const schema = JSON.parse(readFileSync(join(BUILTIN_GAMES_DIR, 'game.schema.json'), 'utf8')) as {
            properties: Record<string, unknown>;
            definitions: Record<string, { properties?: Record<string, unknown> }>;
        };
        expect(Object.keys(schema.properties).sort()).toEqual(Object.keys(gameConfigSchema.shape).sort());
        const target = Object.keys(schema.definitions['target']!.properties!).sort();
        expect(target).toEqual(['appId', 'exe', 'launchViaStore', 'pathPattern', 'projectRoot']);
        expect(Object.keys(schema.definitions['modloader']!.properties!).sort()).toEqual(
            ['channel', 'kind', 'patches', 'required', 'settings', 'stripArchiveRoot', 'url', 'version'].sort(),
        );
        expect(existsSync(join(BUILTIN_GAMES_DIR, 'README.md'))).toBe(true);
    });
});
