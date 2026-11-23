import { describe, expect, it } from 'vitest';
import { contrast, deriveTokens, normalizeThemeVars, parseColor } from './derive';
import { AUTO_THEME_ID, DEFAULT_THEME_ID, backgroundUrl, gameTheme, resolveTheme } from './registry';
import { THEME_TOKENS } from './types';

const game = (over: Partial<Parameters<typeof gameTheme>[0] & object> = {}) => ({ key: 'g', name: 'G', defaultThemeId: null, themeVars: null, ...over });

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

describe('"Match my game"', () => {
    it('uses the game’s own theme file first', () => {
        const theme = gameTheme(game({ themeVars: { '--dek-body-color': '#120b06', '--dek-modal-body-color': '#1d120a', '--dek-primary-normal': '#7a3d17' }, defaultThemeId: 'pals' }));
        expect(theme.id).toBe('game:g');
        expect(theme.tokens.body).toBe('#120b06');
        expect(theme.tokens.pri).toBe('#7a3d17');
    });

    it('falls back to the default theme id, then the app default', () => {
        expect(gameTheme(game({ defaultThemeId: 'pals' })).id).toBe('pals');
        expect(gameTheme(game({ defaultThemeId: 'nope' })).id).toBe(DEFAULT_THEME_ID);
        expect(gameTheme(game({ themeVars: { '--dek-x': 'url(evil)' } })).id).toBe(DEFAULT_THEME_ID);
        expect(gameTheme(null).id).toBe(DEFAULT_THEME_ID);
    });

    it('resolves stored ids', () => {
        expect(resolveTheme(AUTO_THEME_ID, game({ defaultThemeId: 'stellar' })).id).toBe('stellar');
        expect(resolveTheme('ff7').id).toBe('ff7');
        expect(resolveTheme('missing').id).toBe(DEFAULT_THEME_ID);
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
