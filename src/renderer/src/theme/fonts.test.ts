// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_FONTS, applyFonts, lastAppliedFonts } from './fonts';

beforeEach(() => localStorage.clear());

describe('applyFonts', () => {
    it('writes the stacks and the root size on :root and remembers them for the next start', () => {
        applyFonts({ textFont: 'verdana', headingFont: 'same', textSize: 'lg' });
        const style = document.documentElement.style;
        expect(style.getPropertyValue('--font-text')).toBe("'Verdana', 'Lexend', 'Segoe UI', system-ui, sans-serif");
        expect(style.getPropertyValue('--font-heading')).toBe('var(--font-text)');
        expect(style.getPropertyValue('--root-size')).toBe('17px');
        expect(style.getPropertyValue('--fw-bold')).toBe('700');
        expect(style.getPropertyValue('--fw-black')).toBe('900');
        expect(lastAppliedFonts()).toEqual({ textFont: 'verdana', headingFont: 'same', textSize: 'lg' });
    });
});

describe('lastAppliedFonts', () => {
    it('falls back to the defaults for missing or tampered values', () => {
        expect(lastAppliedFonts()).toEqual(DEFAULT_FONTS);
        localStorage.setItem('umh.lastFonts', JSON.stringify({ textFont: "custom:x'}", headingFont: 'arial', textSize: 'huge' }));
        expect(lastAppliedFonts()).toEqual({ textFont: 'lexend', headingFont: 'arial', textSize: 'md' });
        localStorage.setItem('umh.lastFonts', '{not json');
        expect(lastAppliedFonts()).toEqual(DEFAULT_FONTS);
    });
});
