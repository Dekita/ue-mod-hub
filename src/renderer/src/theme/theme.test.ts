import { describe, expect, it } from 'vitest';
import { contrast, deriveTokens, normalizeThemeVars, parseColor } from './derive';
import { AUTO_THEME_ID, DEFAULT_THEME_ID, backgroundUrl, gameTheme, gameThemes, normalizeThemeId, resolveTheme } from './registry';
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
