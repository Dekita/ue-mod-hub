/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/safe/bbcode.test.ts
*
* The BBCode tokenizer reads the same tokens as the single pattern it replaced, in linear time.
*
*/
import { describe, expect, it } from 'vitest';
import { HOSTILE_DESCRIPTION } from '@/lib/mock-data';
import { MAX_BBCODE_LENGTH, parseBBCode, tokenizer } from './bbcode';

/** The pattern the tokenizer replaced (quadratic on `[x=` with no `]`): what a token is. */
const LEGACY = /\[(\/)?([a-z*]{1,10}[1-6]?)(?:=("[^"\]\n]*"|'[^'\]\n]*'|[^\]\n]*))?\]|<br\s*\/?>|\r?\n/gi;

type Flat = [index: number, whole: string, slash: boolean, name: string, param: string | undefined];

function legacyTokens(source: string): Flat[] {
    const out: Flat[] = [];
    LEGACY.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = LEGACY.exec(source)) !== null) out.push([match.index, match[0], Boolean(match[1]), match[2] ?? '', match[3]]);
    return out;
}

function tokens(source: string): Flat[] {
    const next = tokenizer(source);
    const out: Flat[] = [];
    let from = 0;
    for (let token = next(from); token !== null; token = next(from)) {
        out.push([token.index, token.whole, token.slash, token.name, token.param]);
        from = token.index + token.whole.length;
    }
    return out;
}

const SAMPLES = [
    '',
    'plain text',
    '[b]bold[/b] [i]it[/i] [u]u[/u] [s]s[/s]',
    '[url=https://example.com/a?b=c]link[/url] [url]https://example.com[/url]',
    '[url="https://example.com"]quoted[/url] [url=\'https://example.com\']single[/url]',
    '[color=#ff0000]red[/color][size=3]big[/size][font=Arial]f[/font]',
    '[list]\n[*]one\n[*]two\n[/list]',
    '[list=1][*]a[*]b[/list]',
    '[quote=Someone]said[/quote][spoiler]x[/spoiler]',
    '[h1]Title[/h1][heading]T[/heading][line]',
    'a<br>b<br />c<br/>d<BR  >e',
    'line one\r\nline two\nline three',
    '[b=]empty[/b] [b=x] [=x] [] [/] [b [b= [b=x',
    '[b=one\ntwo] [b="a]b"] [b="a\nb"] [b=\'a"b\']',
    '[abcdefghijk] [abcdefghij] [h7] [h6=] [*] [/*] [B][/B] [URL=X]y[/URL]',
    '[code][b]raw[/b][/code][img]https://example.com/a.png[/img][youtube]abc[/youtube]',
    '[b=[b=[b=x]',
    '[b=[b=[b=\n[i=x]',
    HOSTILE_DESCRIPTION,
];

describe('bbcode tokenizer', () => {
    it('reads the same tokens as the pattern it replaced', () => {
        for (const sample of SAMPLES) expect(tokens(sample), JSON.stringify(sample.slice(0, 60))).toEqual(legacyTokens(sample));
    });

    it('reads the same tokens from random tag soup', () => {
        const pieces = ['[', ']', '=', '/', 'b', 'url', 'h', '1', '7', '*', '"', "'", '\n', '\r\n', '<br>', '<br', ' ', '>', 'x', '[b=', '[/b]', '[i]', '[size=3]', '[url="a"]'];
        let seed = 7;
        const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
        for (let round = 0; round < 400; round++) {
            let source = '';
            const length = 1 + Math.floor(rand() * 40);
            for (let i = 0; i < length; i++) source += pieces[Math.floor(rand() * pieces.length)];
            expect(tokens(source), JSON.stringify(source)).toEqual(legacyTokens(source));
        }
    });

    it('starts from any position, in any order', () => {
        const source = '[b=x] a [i] b\n[u=y] c [s=';
        const next = tokenizer(source);
        const at = (from: number) => {
            LEGACY.lastIndex = from;
            return LEGACY.exec(source)?.index ?? null;
        };
        for (const from of [20, 0, 9, 3, 25, 14, 0, source.length]) expect(next(from)?.index ?? null, `from ${from}`).toBe(at(from));
    });

    it('parses unclosed parameters at the longest accepted length in linear time', () => {
        // One line of `[b=` with no `]`: each one used to be scanned to the end of the line again (100 KB took 4 s).
        const cases = [
            '[b='.repeat(Math.ceil(MAX_BBCODE_LENGTH / 3)),
            '[b="'.repeat(Math.ceil(MAX_BBCODE_LENGTH / 4)),
            "[url='".repeat(Math.ceil(MAX_BBCODE_LENGTH / 6)),
            // The only `]` is after a line break, so no tag before the break has one.
            `${'[b='.repeat(Math.ceil(MAX_BBCODE_LENGTH / 6))}\n${'[i='.repeat(Math.ceil(MAX_BBCODE_LENGTH / 6) - 1)}]`,
            '<br '.repeat(Math.ceil(MAX_BBCODE_LENGTH / 4)),
        ];
        for (const source of cases) {
            expect(source.length).toBeGreaterThanOrEqual(MAX_BBCODE_LENGTH);
            const started = performance.now();
            const tree = parseBBCode(source);
            expect(performance.now() - started, source.slice(0, 12)).toBeLessThan(500);
            expect(tree.length).toBeGreaterThan(0);
        }
    });

    it('keeps an unclosed parameter as text', () => {
        expect(parseBBCode('[b=[b=[b=')).toEqual([{ type: 'text', text: '[b=[b=[b=' }]);
        expect(parseBBCode('[b=[b=x]y')).toEqual([{ type: 'tag', name: 'b', param: '[b=x', children: [{ type: 'text', text: 'y' }] }]);
    });
});
