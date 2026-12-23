/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/nexus.test.ts
*
* htmlToText gives the same text as the patterns it was written with, in linear time.
*
*/
import { describe, expect, it } from 'vitest';
import { decodeEntities } from '@/components/safe/entities';
import { MAX_HTML_LENGTH, htmlToText } from './nexus';

/** htmlToText as it was (quadratic on `<` with no `>`): what the result has to be. */
function legacy(html: string): string {
    const text = html
        .slice(0, 100_000)
        .replace(/<\s*(script|style)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
        .replace(/<\s*li[^>]*>/gi, '\n• ')
        .replace(/<\s*(br|\/p|\/div|\/li|\/ul|\/ol|\/h[1-6])\s*\/?>/gi, '\n')
        .replace(/<[^>]*>/g, '');
    return decodeEntities(text)
        .split('\n')
        .map((line) => line.replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .join('\n');
}

const SAMPLES = [
    'plain text',
    '<ul><li>Fixed &amp; improved</li><li>New <b>thing</b></li></ul>',
    '<script>alert(1)</script>ok<img src=x onerror=alert(1)>',
    'a<br>b&#39;s &#x41;',
    '( High Performance )<br />Added Tweaks &amp; Toggle',
    'See pinned comment for changelog &lt;3',
    '<p>One</p><p>Two</p><div>Three</div><h2>Four</h2>',
    '<ol>\n  <li class="a">first</li>\n  <LI>second</LI>\n</ol>',
    '<style type="text/css">p { color: red }</style>shown<STYLE>x</style >',
    '< script >a</ script >b< / script >c',
    '<script>never closed <b>bold</b>',
    '<script>a<style>b</style>c',
    '<style>a<script>b</script>c</style>d<script>e',
    '<script <script>x</script>y',
    '<scripty>a</script>b<link rel="x">c<listing>d',
    '<li<li>a<li',
    'a < b and c > d <<e>> <',
    '1 <2> 3 <br 4 <br> 5 </p 6',
    '<a href="x>y">z</a>',
];

describe('htmlToText', () => {
    it('gives the same text as the patterns it replaced', () => {
        for (const sample of SAMPLES) expect(htmlToText(sample), sample).toBe(legacy(sample));
    });

    it('gives the same text for random tag soup', () => {
        const pieces = ['<', '>', '/', ' ', '\n', 'script', 'style', 'li', 'br', 'p', 'ul', 'x', '<li>', '</li>', '<br>', '<script>', '</script>', '<style>', '</style>', '<b>', '&amp;', '< /', 'SCRIPT'];
        let seed = 11;
        const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
        for (let round = 0; round < 500; round++) {
            let source = '';
            const length = 1 + Math.floor(rand() * 30);
            for (let i = 0; i < length; i++) source += pieces[Math.floor(rand() * pieces.length)];
            expect(htmlToText(source), JSON.stringify(source)).toBe(legacy(source));
        }
    });

    it('reads no more than the longest accepted length', () => {
        expect(htmlToText(`${'a'.repeat(MAX_HTML_LENGTH)}b`)).toBe('a'.repeat(MAX_HTML_LENGTH));
    });

    it('takes text full of unclosed tags at the longest accepted length in linear time', () => {
        // `<<<<…` with no `>`: each `<` used to be scanned to the end again (100 KB took 7 s).
        const fill = (piece: string) => piece.repeat(Math.ceil(MAX_HTML_LENGTH / piece.length));
        const cases = [fill('<'), fill('<li'), fill('<script'), fill('<script>'), fill('<style>x'), fill('<script></style>'), fill('< '), fill('<br '), fill('</p '), `${fill('<script>')}</script`];
        for (const source of cases) {
            expect(source.length).toBeGreaterThanOrEqual(MAX_HTML_LENGTH);
            const started = performance.now();
            htmlToText(source);
            expect(performance.now() - started, source.slice(0, 16)).toBeLessThan(500);
        }
    });
});
