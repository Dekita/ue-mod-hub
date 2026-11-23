import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_THEME_VARS, isPlainColour, parseThemeFile } from './theme-file';

describe('isPlainColour', () => {
    it('accepts hex and numeric rgb/hsl colours', () => {
        for (const value of ['#fff', '#FFFA', '#050A1E', '#050a1e80', 'rgb(1, 2, 3)', 'rgba(1,2,3,0.5)', 'rgb(10% 20% 30% / 50%)', 'hsl(120deg, 50%, 40%)', 'hsla(120 50% 40% / .3)']) {
            expect(isPlainColour(value), value).toBe(true);
        }
    });

    it('rejects everything else', () => {
        for (const value of [
            'red',
            '#ggg',
            '#12345',
            'var(--dek-text-color)',
            'url(https://e.com/x.png)',
            'rgb(1, 2)',
            'rgb(1, 2, 3, 4, 5)',
            'rgb(calc(1), 2, 3)',
            'rgb(1, 2, 3) url(x)',
            'expression(alert(1))',
            'rgb(1e3, 2, 3)',
            '',
            `#${'f'.repeat(70)}`,
        ]) {
            expect(isPlainColour(value), value).toBe(false);
        }
    });
});

describe('parseThemeFile', () => {
    it('extracts --dek-* colours and drops the rest', () => {
        const parsed = parseThemeFile(`/* header; --dek-in-comment: #000; */
:root {
    --dek-gen-version: 0.96;
    --dek-body-color: #050A1E;
    --dek-modal-text-color: var(--dek-text-color);
    --dek-BG-image: url("x.png");
    --other: #fff;
    --dek-text-color:   rgb( 1 ,2,  3 );
    --dek-last: #abc
}`);
        expect(parsed.vars).toEqual({ '--dek-body-color': '#050A1E', '--dek-text-color': 'rgb( 1 ,2, 3 )', '--dek-last': '#abc' });
        expect(parsed.dropped).toEqual(['--dek-gen-version', '--dek-modal-text-color', '--dek-bg-image']);
    });

    it('caps the number of variables', () => {
        const lines = Array.from({ length: MAX_THEME_VARS + 5 }, (_, i) => `--dek-v${i}: #000;`).join('\n');
        expect(Object.keys(parseThemeFile(`:root{${lines}}`).vars)).toHaveLength(MAX_THEME_VARS);
    });

    it('reads a classic theme file', () => {
        const text = readFileSync(join(process.cwd(), 'src', 'renderer', 'scripts', 'theme-sources', 'pals.css'), 'utf8');
        const vars = parseThemeFile(text).vars;
        expect(Object.keys(vars).length).toBeGreaterThan(10);
        for (const value of Object.values(vars)) expect(isPlainColour(value)).toBe(true);
    });
});
