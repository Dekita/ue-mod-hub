/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/catalog/theme-file.test.ts
* 
* Tests for the theme file colour parsing and plain-colour validation.
* 
*/
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_THEME_FILE_BYTES, MAX_THEME_VARS, isPlainColour, parseThemeFile } from './theme-file';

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

    it('reads a game folder theme file', () => {
        const text = readFileSync(join(process.cwd(), 'resources', 'games', 'palworld', 'theme.css'), 'utf8');
        const vars = parseThemeFile(text).vars;
        expect(Object.keys(vars).length).toBeGreaterThan(10);
        for (const value of Object.values(vars)) expect(isPlainColour(value)).toBe(true);
    });
});

describe('parseThemeFile on a file written to stall it', () => {
    /** What the declarations were once found with: the reference the reader is checked against. */
    const REFERENCE = /--dek-([a-z0-9]+(?:-[a-z0-9]+)*)\s*:\s*([^;{}]*?)\s*(?:;|(?=\}))/gi;
    const byReference = (text: string): [string, string][] =>
        [...text.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, ' ').matchAll(REFERENCE)].map((match) => [`--dek-${match[1]!.toLowerCase()}`, match[2]!.replace(/\s+/g, ' ').trim()]);

    it('reads the same declarations as before, in every shape a file can take', () => {
        const texts = [
            ':root{--dek-a:#fff;--dek-b: #000 }',
            '--dek-a-:#fff; --dek-a--dek-b: #abc; --dek--c:#fff; --dek-:#fff;',
            '--dek-a: --dek-b: #fff; --dek-c:#123;',
            '--dek-a: #fff { --dek-b: #000; } --dek-c: #111',
            '--dek-A-B9 \t\n : \n #FfF \n ; --DEK-x:#000}',
            '/* --dek-a:#fff; */ --dek-b:#000; /* never closed --dek-c:#111;',
            '--dek-a:#fff/* in a value */;--dek-b:rgb(1, 2, 3)}',
            '--dek-a:;--dek-b:}--dek-c',
            '--dek---dek---dek-a:#fff;',
            'İ --dek-a:#fff; ß --dek-b:#000;',
        ];
        for (const file of readdirSync(join(process.cwd(), 'resources', 'games'), { withFileTypes: true })) {
            const theme = join(process.cwd(), 'resources', 'games', file.name, 'theme.css');
            if (file.isDirectory() && existsSync(theme)) texts.push(readFileSync(theme, 'utf8'));
        }
        for (const text of texts) {
            const expected = byReference(text);
            const parsed = parseThemeFile(text);
            const wanted = Object.fromEntries(expected.filter(([, value]) => isPlainColour(value)));
            expect(parsed.vars, text.slice(0, 60)).toEqual(wanted);
            expect(parsed.dropped, text.slice(0, 60)).toEqual(expected.filter(([, value]) => !isPlainColour(value)).map(([name]) => name));
        }
    });

    it('reads the largest file it takes in well under a second, whatever is in it', () => {
        const fill = (unit: string): string => unit.repeat(Math.ceil(MAX_THEME_FILE_BYTES / unit.length)).slice(0, MAX_THEME_FILE_BYTES);
        const files = [
            // The one that took seconds: a name, a colon, then nothing but spaces.
            `--dek-a:${' '.repeat(MAX_THEME_FILE_BYTES)}`,
            `--dek-a:${' '.repeat(2000)}`,
            fill('--dek-a: '),
            fill('--dek-a \t'),
            fill('--dek-'),
            fill('--dek-a-'),
            fill('--dek-a--dek-b '),
            fill('--dek-a:#fff '),
            fill('/*'),
            fill('/* */'),
            `--dek-${'a'.repeat(MAX_THEME_FILE_BYTES)}`,
            `--dek-${'a-'.repeat(MAX_THEME_FILE_BYTES / 2)}`,
            fill('--dek-a:\n'),
            fill('--dek-a:{'),
        ];
        for (const text of files) {
            const started = performance.now();
            parseThemeFile(text);
            expect(performance.now() - started, JSON.stringify(text.slice(0, 24))).toBeLessThan(500);
        }
    });
});
