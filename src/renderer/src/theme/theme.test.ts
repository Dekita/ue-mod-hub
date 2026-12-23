/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/theme/theme.test.ts
* 
* Tests for colour parsing, theme variable normalization, per-game theme derivation and the
* contrast of every built-in and game theme as the window paints it (translucent surfaces over art).
* 
*/
import { describe, expect, it } from 'vitest';
import { BACKDROP_MAX, SURFACE_ALPHA, WELL_ALPHA, contrast, contrastChecks, deriveTokens, normalizeThemeVars, parseColor, parseThemeFile, surfaceViews } from './derive';
import { AUTO_THEME_ID, DEFAULT_THEME_ID, backgroundUrl, gameTheme, gameThemes, normalizeThemeId, resolveTheme } from './registry';
import { GENERATED_THEMES } from './themes.generated';
import { THEME_TOKENS } from './types';

const game = (over: Partial<Parameters<typeof gameTheme>[0] & object> = {}) => ({ key: 'g', name: 'G', themeVars: null as Record<string, string> | null, ...over });

describe('parseColor / normalizeThemeVars', () => {
    it('reads the plain colour forms game theme files may use', () => {
        expect(parseColor('#abc')).toBe('#aabbcc');
        expect(parseColor('#112233ff')).toBe('#112233');
        expect(parseColor('rgb(255, 0, 0)')).toBe('#ff0000');
        expect(parseColor('rgba(0 128 255 / 0.5)')).toBe('#0080ff');
        expect(parseColor('hsl(120, 100%, 25%)')).toBe('#008000');
        expect(parseColor('var(--dek-x)')).toBeNull();
        expect(parseColor('url(x)')).toBeNull();
    });

    it('strips the --dek- prefix and drops unusable values', () => {
        expect(normalizeThemeVars({ '--dek-body-color': '#000', 'text-color': 'rgb(255,255,255)', '--dek-bad': 'red' })).toEqual({ 'body-color': '#000000', 'text-color': '#ffffff' });
    });
});

describe('deriveTokens', () => {
    it('fills every token and keeps body text readable', () => {
        const { scheme, tokens } = deriveTokens('t', { 'body-color': '#101820', 'modal-body-color': '#15232b', 'text-color': '#555555' });
        expect(scheme).toBe('dark');
        for (const token of THEME_TOKENS) expect(tokens[token]).toMatch(/^#[0-9a-f]{6}$/);
        expect(contrast(tokens.text ?? '', tokens.panel ?? '')).toBeGreaterThanOrEqual(7);
    });
});

/**
 * Files on disk: styles.css and every game's own theme file (resources/games/<key>/theme.css,
 * derived as "Match my game" does). Vitest stubs CSS imports (even ?raw), so they are read with
 * node:fs, imported untyped because the renderer's tsconfig has no Node types.
 */
interface Fs {
    readFileSync(path: URL, encoding: 'utf8'): string;
    readdirSync(path: URL): string[];
    existsSync(path: URL): boolean;
}
const fs = (await import(/* @vite-ignore */ `node:${'fs'}`)) as Fs;
const GAMES_DIR = new URL('../../../../resources/games/', import.meta.url);
const stylesCss = fs.readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const GAME_THEME_FILES = fs
    .readdirSync(GAMES_DIR)
    .map((key) => ({ key, file: new URL(`${key}/theme.css`, GAMES_DIR) }))
    .filter(({ file }) => fs.existsSync(file))
    .map(({ key, file }) => ({ key, css: fs.readFileSync(file, 'utf8') }));
const ALL_THEMES = [
    ...GENERATED_THEMES.map((t) => ({ id: t.id, scheme: t.scheme, tokens: t.tokens as Record<string, string> })),
    ...GAME_THEME_FILES.map(({ key, css }) => ({ id: `game:${key}`, ...deriveTokens(key, parseThemeFile(css)) })),
];
const failing = (scheme: 'dark' | 'light', tokens: Record<string, string>) =>
    contrastChecks(scheme, tokens)
        .filter((c) => c.ratio < c.target)
        .map((c) => `${c.fg} on ${c.on}: ${c.ratio.toFixed(2)}:1 < ${c.target}:1`);

describe('contrast as painted', () => {
    it('finds the built-in theme and every game theme', () => {
        expect(ALL_THEMES.some((t) => t.id === 'modhub')).toBe(true);
        expect(ALL_THEMES.some((t) => t.id === 'game:palworld')).toBe(true);
        expect(ALL_THEMES.length).toBeGreaterThan(5);
        // The files were really read (a stubbed import would give the app's defaults).
        expect(ALL_THEMES.find((t) => t.id === 'game:palworld')?.tokens.body).toBe('#101820');
    });

    it('derive.ts blends surfaces with the alphas styles.css paints them at', () => {
        const pct = (name: string) => Number(new RegExp(`--${name}:\\s*([\\d.]+)%`).exec(stylesCss)?.[1]) / 100;
        expect(pct('surface-alpha')).toBe(SURFACE_ALPHA);
        expect(pct('well-alpha')).toBe(WELL_ALPHA);
    });

    it('sees each translucent surface over dark and light art, and solid', () => {
        const views = surfaceViews({ body: '#101820', panel: '#15232b' });
        expect(views.panel).toContain('#15232b');
        // Over the body under near-white art at full strength, the panel shows lighter than itself.
        const overLight = views.panel.at(-1) ?? '';
        expect(contrast(overLight, '#000000')).toBeGreaterThan(contrast('#15232b', '#000000'));
        expect(overLight).not.toBe('#15232b');
        expect(BACKDROP_MAX).toBeGreaterThan(0);
    });

    for (const theme of ALL_THEMES) {
        it(`${theme.id}: text ≥ 7:1 / 4.5:1 and marks ≥ 3:1 on every surface view`, () => {
            expect(failing(theme.scheme, theme.tokens)).toEqual([]);
        });
    }

    it('keeps the Palworld "Installed" strip readable (accent text on the accent ledge)', () => {
        const palworld = ALL_THEMES.find((t) => t.id === 'game:palworld');
        expect(contrast(palworld?.tokens['acc-text'] ?? '', palworld?.tokens['acc-lo'] ?? '')).toBeGreaterThanOrEqual(4.5);
    });

    it('also holds for a light game theme and a mid-tone bar', () => {
        const light = deriveTokens('light', { 'body-color': '#e8e4da', 'modal-body-color': '#f4f1ea', 'card-body-color': '#ffffff', 'text-color': '#6a6a6a', 'info-normal': '#7a9a8a', 'success-normal': '#5aa05a', 'success-darker': '#3f7a3f', 'warning-normal': '#d8a040' });
        expect(light.scheme).toBe('light');
        expect(failing(light.scheme, light.tokens)).toEqual([]);
        const mid = deriveTokens('mid', { 'body-color': '#101820', 'modal-body-color': '#15232b', 'info-normal': '#538d74', 'success-normal': '#6d9254', 'success-darker': '#506e3f', 'warning-normal': '#a9693d' });
        expect(failing(mid.scheme, mid.tokens)).toEqual([]);
    });
});

const VARS = { '--dek-body-color': '#120b06', '--dek-modal-body-color': '#1d120a', '--dek-primary-normal': '#7a3d17' };

describe('game themes', () => {
    it('"Match my game" uses the game’s theme.css, else the app theme', () => {
        const theme = gameTheme(game({ themeVars: VARS }));
        expect(theme.id).toBe('game:g');
        expect(theme.tokens.body).toBe('#120b06');
        expect(theme.tokens.pri).toBe('#7a3d17');
        expect(gameTheme(game()).id).toBe(DEFAULT_THEME_ID);
        expect(gameTheme(game({ themeVars: { '--dek-x': 'url(evil)' } })).id).toBe(DEFAULT_THEME_ID);
        expect(gameTheme(null).id).toBe(DEFAULT_THEME_ID);
    });

    it('offers one theme per game config that has a theme.css, by name', () => {
        const catalog = [game({ key: 'zed', name: 'Zed', themeVars: VARS }), game({ key: 'none', name: 'None' }), game({ key: 'alpha', name: 'Alpha', themeVars: VARS })];
        expect(gameThemes(catalog).map((c) => c.id)).toEqual(['game:alpha', 'game:zed']);
        expect(gameThemes(undefined)).toEqual([]);
    });

    it('resolves stored ids against the active game and the catalog', () => {
        const palworld = game({ key: 'palworld', name: 'Palworld', themeVars: VARS });
        expect(resolveTheme(AUTO_THEME_ID, palworld).id).toBe('game:palworld');
        expect(resolveTheme('game:palworld', null, [palworld]).id).toBe('game:palworld');
        expect(resolveTheme('game:palworld', palworld).id).toBe('game:palworld');
        expect(resolveTheme('game:gone', null, [palworld]).id).toBe(DEFAULT_THEME_ID);
        expect(resolveTheme(DEFAULT_THEME_ID, palworld).id).toBe(DEFAULT_THEME_ID);
    });

    it('maps theme ids from before game themes moved into the game folders', () => {
        expect(normalizeThemeId('pals')).toBe('game:palworld');
        expect(normalizeThemeId('stellar')).toBe('game:stellar-blade');
        expect(normalizeThemeId('4')).toBe('game:orcs-must-die-3');
        expect(normalizeThemeId('dek-light')).toBe(AUTO_THEME_ID);
        expect(normalizeThemeId(undefined)).toBe(AUTO_THEME_ID);
        expect(normalizeThemeId('modhub')).toBe('modhub');
        expect(resolveTheme('pals', null, [game({ key: 'palworld', name: 'Palworld', themeVars: VARS })]).id).toBe('game:palworld');
    });
});

describe('backgroundUrl', () => {
    const catalog = [
        { key: 'palworld', art: { card: 'c', backgrounds: ['p1', 'p2'] } },
        { key: 'empty', art: { card: null, backgrounds: [] } },
    ];
    it('maps ids onto the definitions’ art', () => {
        expect(backgroundUrl('active:2', catalog, 'palworld')).toBe('p2');
        expect(backgroundUrl('palworld:1', catalog, 'empty')).toBe('p1');
        expect(backgroundUrl('active:1', catalog, 'empty')).toBeNull();
        expect(backgroundUrl('palworld:3', catalog, null)).toBeNull();
        expect(backgroundUrl('../x:1', catalog, null)).toBeNull();
        expect(backgroundUrl(null, catalog, 'palworld')).toBeNull();
    });
});
