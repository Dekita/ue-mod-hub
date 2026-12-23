/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/catalog/builtin.test.ts
* 
* Tests for sanity checks on the shipped built-in game configs in resources/games.
* 
* Sanity checks on the shipped game configs in resources/games (replaces the old hard-coded catalog tests).
* 
*/
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILTIN_GAMES_DIR } from '../testing/builtin-catalog';
import { loadGameCatalog } from './loader';
import { GAME_KEY_PATTERN, gameConfigSchema } from './schema';

const loaded = loadGameCatalog(BUILTIN_GAMES_DIR);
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

    it('only uses https for loader downloads and patches, with patch paths inside the game', () => {
        for (const game of catalog) {
            for (const variant of Object.values(game.variants)) {
                for (const spec of variant.modloaders) {
                    expect(spec.sources.length, game.key).toBeGreaterThan(0);
                    for (const source of spec.sources) {
                        if (source.type === 'url') expect(source.url).toMatch(/^https:\/\//);
                        if (source.type === 'github') {
                            expect(source.repo).toMatch(/^[\w-]+\/[\w.-]+$/);
                            if (source.asset) expect(() => new RegExp(source.asset!, 'i')).not.toThrow();
                        }
                    }
                    for (const [path, url] of Object.entries(spec.patches)) {
                        expect(url).toMatch(/^https:\/\//);
                        expect(path).not.toMatch(/^[\\/]|^[a-z]:|\.\./i);
                    }
                    for (const key of Object.keys(spec.settings)) expect(key).toMatch(/^[\w ]+\.[\w ]+$/);
                }
            }
        }
    });

    it('converts the old UE4SS channels to the same downloads', () => {
        const ue4ss = (key: string, variant: 'game' | 'demo' | 'server' = 'game') => catalog.find((g) => g.key === key)?.variants[variant]?.modloaders.find((s) => s.kind === 'ue4ss');
        expect(ue4ss('palworld')).toMatchObject({ required: true, sources: [{ type: 'github', repo: 'UE4SS-RE/RE-UE4SS', tag: 'v3.0.1' }] });
        expect(new RegExp((ue4ss('palworld')!.sources[0] as { asset: string }).asset, 'i').test('UE4SS_v3.0.1.zip')).toBe(true);
        expect(new RegExp((ue4ss('palworld')!.sources[0] as { asset: string }).asset, 'i').test('zDEV-UE4SS_v3.0.1.zip')).toBe(false);
        const experimental = ue4ss('mgs-delta')!.sources[0] as { tag: string; asset: string };
        expect(experimental.tag).toBe('experimental-latest');
        expect(new RegExp(experimental.asset, 'i').test('UE4SS_v3.0.1-500-gabc.zip')).toBe(true);
        expect(new RegExp(experimental.asset, 'i').test('zDEV-UE4SS_v3.0.1-500-gabc.zip')).toBe(true);
        expect(new RegExp(experimental.asset, 'i').test('zCustomGameConfigs.zip')).toBe(false);
        expect(ue4ss('stellar-blade')).toMatchObject({ stripArchiveRoot: true, sources: [{ type: 'url', url: expect.stringMatching(/^https:\/\/github\.com\/Chrisr0\//) }] });
        expect(catalog.filter((g) => Object.values(g.variants).some((v) => v.modloaders.length > 0))).toHaveLength(10);
    });

    it('lists DNA:UE for its two games but keeps it switched off (invisible) until it is released', () => {
        for (const key of ['stellar-blade', 'ff7rebirth']) {
            const raw = JSON.parse(readFileSync(join(BUILTIN_GAMES_DIR, key, 'game.json'), 'utf8')) as { variants: { game: { modloaders: { dna: { enabled: boolean } } } } };
            expect(raw.variants.game.modloaders.dna.enabled, key).toBe(false);
        }
        for (const game of catalog) {
            for (const variant of Object.values(game.variants)) expect(variant.modloaders.some((s) => s.kind === 'dna'), game.key).toBe(false);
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
            for (const name of [config.art?.card, ...(config.art?.backgrounds ?? [])]) {
                if (name) expect(existsSync(join(dir, name)), `${game.key}/${name}`).toBe(true);
            }
            expect(game.art.card, game.key).toMatch(new RegExp(`^app://game-art/${game.key}/card\\.webp\\?v=\\d+$`));
            expect(game.description, game.key).toBeTruthy();
            expect(loaded.files.get(game.key)?.size).toBe((game.art.card ? 1 : 0) + game.art.backgrounds.length);
        }
    });

    it('ships a theme.css with usable colours for every game', () => {
        for (const game of catalog) {
            expect(existsSync(join(BUILTIN_GAMES_DIR, game.key, 'theme.css')), game.key).toBe(true);
            expect(Object.keys(game.themeVars ?? {}).length, game.key).toBeGreaterThan(10);
        }
    });

    it('leaves only the app theme built into the renderer', () => {
        expect([...rendererThemeIds()]).toEqual(['modhub']);
    });

    it('ships no stray files in the game folders', () => {
        for (const game of catalog) {
            for (const name of readdirSync(join(BUILTIN_GAMES_DIR, game.key))) {
                expect(name, `${game.key}/${name}`).toMatch(/^(game\.json|theme\.css|card\.webp|bg\d+\.webp)$/);
            }
        }
    });

    it('has a README for the configs folder', () => {
        expect(existsSync(join(BUILTIN_GAMES_DIR, 'README.md'))).toBe(true);
    });
});
