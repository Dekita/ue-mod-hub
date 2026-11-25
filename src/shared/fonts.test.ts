import { describe, expect, it } from 'vitest';
import { settingsPatchSchema } from './contract';
import { FONT_WEIGHTS, customFontChoice, fontStack, fontWeights, isFontChoice, isValidCustomFontName, normalizeCustomFontName, parseFontChoice } from './fonts';

describe('custom font names', () => {
    it('accepts plain family names', () => {
        for (const name of ['Comic Neue', 'Fira_Code', 'Noto Sans JP', 'Source-Sans-3', 'メイリオ', 'A']) expect(isValidCustomFontName(name)).toBe(true);
    });

    it('rejects anything that could escape a quoted CSS font-family', () => {
        for (const name of [
            '',
            ' Arial',
            'Arial ',
            'Comic  Sans',
            "Arial'",
            'Arial"',
            'Arial, serif',
            'Arial;',
            'a{b}',
            'url(x)',
            'x\\27',
            'Arial\nBody',
            'a'.repeat(61),
        ])
            expect(isValidCustomFontName(name), name).toBe(false);
    });

    it('normalizes what was typed', () => {
        expect(normalizeCustomFontName('  Comic   Neue ')).toBe('Comic Neue');
        expect(normalizeCustomFontName("Comic Neue'")).toBeNull();
        expect(normalizeCustomFontName('   ')).toBeNull();
    });
});

describe('font choices', () => {
    it('parses presets, custom names and "same" per role', () => {
        expect(parseFontChoice('verdana', 'text')).toMatchObject({ kind: 'preset', preset: { label: 'Verdana' } });
        expect(parseFontChoice('custom:Comic Neue', 'text')).toEqual({ kind: 'custom', name: 'Comic Neue' });
        expect(parseFontChoice('same', 'heading')).toEqual({ kind: 'same' });
        expect(parseFontChoice('same', 'text')).toBeNull();
        expect(parseFontChoice('lexend-zetta', 'text')).toBeNull();
        expect(parseFontChoice('lexend', 'heading')).toMatchObject({ kind: 'preset' });
        expect(parseFontChoice('papyrus', 'text')).toBeNull();
        expect(parseFontChoice("custom:x'}", 'text')).toBeNull();
        expect(parseFontChoice(5, 'text')).toBeNull();
        expect(isFontChoice(customFontChoice('Fira Code'), 'heading')).toBe(true);
    });
});

describe('fontStack', () => {
    it('keeps the bundled font right after the chosen family', () => {
        expect(fontStack('lexend', 'text')).toBe("'Lexend', 'Segoe UI', system-ui, sans-serif");
        expect(fontStack('verdana', 'text')).toBe("'Verdana', 'Lexend', 'Segoe UI', system-ui, sans-serif");
        expect(fontStack('georgia', 'text')).toBe("'Georgia', 'Lexend', serif, 'Segoe UI', system-ui, sans-serif");
        expect(fontStack('custom:Comic Neue', 'text')).toBe("'Comic Neue', 'Lexend', 'Segoe UI', system-ui, sans-serif");
        expect(fontStack('system', 'text')).toBe("system-ui, 'Segoe UI', 'Lexend', sans-serif");
        expect(fontStack('atkinson-hyperlegible', 'text')).toBe("'Atkinson Hyperlegible Next', 'Lexend', 'Segoe UI', system-ui, sans-serif");
        expect(fontStack('source-sans-3', 'heading')).toBe("'Source Sans 3', 'Lexend Zetta', 'Lexend', 'Segoe UI', system-ui, sans-serif");
    });

    it('falls back to Lexend Zetta for headings, or follows the text font', () => {
        expect(fontStack('lexend-zetta', 'heading')).toBe("'Lexend Zetta', 'Lexend', 'Segoe UI', system-ui, sans-serif");
        expect(fontStack('custom:Comic Neue', 'heading')).toBe("'Comic Neue', 'Lexend Zetta', 'Lexend', 'Segoe UI', system-ui, sans-serif");
        expect(fontStack('same', 'heading')).toBe('var(--font-text)');
    });

    it('uses the default for invalid values', () => {
        expect(fontStack("custom:x'; } * { color: red", 'text')).toBe(fontStack('lexend', 'text'));
        expect(fontStack(undefined, 'heading')).toBe(fontStack('lexend-zetta', 'heading'));
    });
});

describe('fontWeights', () => {
    it('keeps the lighter scale for the Lexend family only', () => {
        expect(fontWeights('lexend')).toEqual(FONT_WEIGHTS.heavy);
        expect(fontWeights('lexend-deca')).toEqual(FONT_WEIGHTS.heavy);
        expect(fontWeights('nunito')).toEqual(FONT_WEIGHTS.normal);
        expect(fontWeights('custom:Comic Neue')).toEqual(FONT_WEIGHTS.normal);
        expect(fontWeights('nonsense')).toEqual(FONT_WEIGHTS.heavy);
    });
});

describe('settings patch', () => {
    it('validates font fields', () => {
        expect(settingsPatchSchema.safeParse({ appearance: { textFont: 'custom:Comic Neue', headingFont: 'same', textSize: 'sm' } }).success).toBe(true);
        expect(settingsPatchSchema.safeParse({ appearance: { textFont: 'custom:Comic Neue;' } }).success).toBe(false);
        expect(settingsPatchSchema.safeParse({ appearance: { headingFont: 'papyrus' } }).success).toBe(false);
        expect(settingsPatchSchema.safeParse({ appearance: { textSize: 'huge' } }).success).toBe(false);
    });
});
