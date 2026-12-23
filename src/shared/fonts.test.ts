/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/shared/fonts.test.ts
* 
* Tests for parsing and validating font choices, including bundled presets and the heading-only same
* option.
* 
*/
import { describe, expect, it } from 'vitest';
import { settingsPatchSchema } from './contract';
import { FONT_WEIGHTS, fontStack, fontWeights, isFontChoice, parseFontChoice } from './fonts';

describe('font choices', () => {
    it('accepts the bundled fonts, and "same" for headings only', () => {
        expect(parseFontChoice('nunito', 'text')).toMatchObject({ kind: 'preset', preset: { label: 'Nunito' } });
        expect(parseFontChoice('same', 'heading')).toEqual({ kind: 'same' });
        expect(parseFontChoice('same', 'text')).toBeNull();
        expect(isFontChoice('source-sans-3', 'heading')).toBe(true);
    });

    it('rejects removed and unknown choices', () => {
        for (const value of ['lexend-zetta', 'verdana', 'system', 'custom:Comic Neue', '', 5, null]) {
            expect(isFontChoice(value, 'text'), String(value)).toBe(false);
            expect(isFontChoice(value, 'heading'), String(value)).toBe(false);
        }
    });
});

describe('fontStack', () => {
    it('puts Lexend after the chosen font', () => {
        expect(fontStack('lexend', 'text')).toBe("'Lexend', 'Segoe UI', system-ui, sans-serif");
        expect(fontStack('nunito', 'text')).toBe("'Nunito', 'Lexend', 'Segoe UI', system-ui, sans-serif");
        expect(fontStack('atkinson-hyperlegible', 'heading')).toBe("'Atkinson Hyperlegible Next', 'Lexend', 'Segoe UI', system-ui, sans-serif");
        expect(fontStack('same', 'heading')).toBe('var(--font-text)');
    });

    it('uses the default for invalid values', () => {
        expect(fontStack('verdana', 'text')).toBe(fontStack('lexend', 'text'));
        expect(fontStack('lexend-zetta', 'heading')).toBe('var(--font-text)');
    });
});

describe('fontWeights', () => {
    it('keeps the lighter scale for the Lexend family only', () => {
        expect(fontWeights('lexend')).toEqual(FONT_WEIGHTS.heavy);
        expect(fontWeights('lexend-deca')).toEqual(FONT_WEIGHTS.heavy);
        expect(fontWeights('nunito')).toEqual(FONT_WEIGHTS.normal);
        expect(fontWeights('nonsense')).toEqual(FONT_WEIGHTS.heavy);
    });
});

describe('settings patch', () => {
    it('validates font fields', () => {
        expect(settingsPatchSchema.safeParse({ appearance: { textFont: 'nunito', headingFont: 'same', textSize: 'sm' } }).success).toBe(true);
        expect(settingsPatchSchema.safeParse({ appearance: { textFont: 'custom:Comic Neue' } }).success).toBe(false);
        expect(settingsPatchSchema.safeParse({ appearance: { headingFont: 'lexend-zetta' } }).success).toBe(false);
        expect(settingsPatchSchema.safeParse({ appearance: { textSize: 'huge' } }).success).toBe(false);
    });
});
