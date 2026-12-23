/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/safe/SafeContent.test.tsx
* 
* Tests for the safe renderers of untrusted BBCode, Markdown and plain text content.
* 
*/
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@/test/render';
import { HOSTILE_DESCRIPTION } from '@/lib/mock-data';
import { SafeBBCode } from './SafeBBCode';
import { SafeMarkdown } from './SafeMarkdown';
import { PlainText } from './PlainText';
import { MAX_BBCODE_LENGTH, MAX_DEPTH, parseBBCode } from './bbcode';
import { decodeEntities, stripUnsafeChars } from './entities';

const invoke = vi.fn(() => Promise.resolve());

beforeEach(() => {
    invoke.mockClear();
    (window as unknown as { api: unknown }).api = { invoke, on: () => () => undefined, pathForFile: () => '' };
});
afterEach(cleanup);

/** Asserts nothing in the rendered tree can execute script or leak a request to a non-https origin. */
function expectInert(container: HTMLElement) {
    expect(container.querySelectorAll('script, iframe, object, embed, style, link, meta, base, form, svg').length).toBe(0);
    for (const el of container.querySelectorAll('*')) {
        for (const attr of el.getAttributeNames()) {
            expect(attr.startsWith('on'), `${el.tagName} has ${attr}`).toBe(false);
            expect(attr).not.toBe('srcdoc');
        }
        const style = el.getAttribute('style') ?? '';
        expect(style).not.toMatch(/url\(|expression|javascript|;.*;/i);
    }
    for (const a of container.querySelectorAll('a')) {
        expect(a.getAttribute('href')).toMatch(/^https?:\/\//);
    }
    for (const img of container.querySelectorAll('img')) {
        expect(img.getAttribute('src')).toMatch(/^https:\/\//);
        expect(img.getAttribute('referrerpolicy')).toBe('no-referrer');
        expect(img.getAttribute('loading')).toBe('lazy');
    }
}

function renderBB(source: string) {
    return render(<SafeBBCode source={source} />).container;
}

describe('SafeBBCode: injection attempts render inert', () => {
    it('neutralises the full hostile sample', () => {
        const container = renderBB(HOSTILE_DESCRIPTION);
        expectInert(container);
        expect(container.querySelectorAll('a').length).toBe(0);
        expect(container.querySelectorAll('img').length).toBe(0);
        // Raw HTML is shown as text, never parsed.
        expect(container.textContent).toContain("<script>alert('xss')</script>");
        expect(container.textContent).toContain('<img src=x onerror=alert(1)>');
    });

    const cases: [string, string][] = [
        ['url param javascript:', "[url=javascript:alert('x')]a[/url]"],
        ['url param mixed case + spaces', '[url=  JaVaScRiPt:alert(1)]a[/url]'],
        ['url param tab entity split', '[url=java&#x09;script:alert(1)]a[/url]'],
        ['url param newline entity split', '[url=java&#10;script:alert(1)]a[/url]'],
        ['url param quoted attribute break-out', '[url="https://ok.com" onclick="alert(1)"]a[/url]'],
        ['url param vbscript', '[url=vbscript:msgbox(1)]a[/url]'],
        ['url body data:', '[url]data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==[/url]'],
        ['url body file:', '[url]file:///C:/Windows/System32/calc.exe[/url]'],
        ['url param file:', '[url=file:///etc/passwd]a[/url]'],
        ['url param relative path', '[url=/settings]a[/url]'],
        ['url param credentials', '[url=https://user:pass@evil.com]a[/url]'],
        ['email tag', '[email=javascript:alert(1)]a[/email]'],
        ['img javascript', '[img]javascript:alert(1)[/img]'],
        ['img data svg', '[img]data:image/svg+xml,<svg onload=alert(1)>[/img]'],
        ['img http (insecure)', '[img]http://tracker.example.com/p.png[/img]'],
        ['img attribute break-out', '[img]https://x.com/a.png" onerror="alert(1)[/img]'],
        ['color css injection', '[color=red;background:url(javascript:alert(1))]a[/color]'],
        ['color attribute break-out', '[color=#f00" onmouseover="alert(1)]a[/color]'],
        ['color expression', '[color=expression(alert(1))]a[/color]'],
        ['size attribute break-out', '[size=7" onmouseover="alert(1)]a[/size]'],
        ['size css', '[size=10px;background:url(x)]a[/size]'],
        ['font css', '[font=Arial;}</style><script>alert(1)</script>]a[/font]'],
        ['quote param html', '[quote=<b onmouseover=alert(1)>evil</b>]q[/quote]'],
        ['spoiler param html', '[spoiler=<img src=x onerror=alert(1)>]s[/spoiler]'],
        ['list param', '[list=1" onclick="alert(1)][*]a[/list]'],
        ['youtube payload', '[youtube]"><script>alert(1)</script>[/youtube]'],
        ['youtube javascript url', '[youtube]javascript:alert(1)//youtube.com/watch?v=abcdefgh[/youtube]'],
        ['code with html', '[code]<script>alert(1)</script>[/code]'],
        ['heading with html', '[heading]<iframe src=javascript:alert(1)>[/heading]'],
        ['entity-encoded script', '&lt;script&gt;alert(1)&lt;/script&gt;'],
        ['numeric entity script', '&#60;script&#62;alert(1)&#60;/script&#62;'],
        ['nested url in url', '[url=https://ok.com][url=javascript:alert(1)]x[/url][/url]'],
        ['bidi / zero-width in scheme', `[url=java${String.fromCharCode(0x200b)}script:alert(1)]a[/url]`],
    ];

    it.each(cases)('%s', (_name, source) => {
        const container = renderBB(source);
        expectInert(container);
        for (const a of container.querySelectorAll('a')) {
            // Only genuinely safe web links survive.
            expect(new URL(a.href).protocol).toMatch(/^https?:$/);
            expect(a.href).not.toMatch(/javascript|vbscript|data:|file:/i);
        }
    });

    it('keeps the label of refused links as plain, non-clickable text', () => {
        for (const href of ['javascript:alert(1)', 'file:///C:/x.exe', 'data:text/html,<b>x</b>']) {
            const container = renderBB(`[url=${href}]Label[/url]`);
            expect(container.querySelector('a')).toBeNull();
            expect(container.textContent).toContain('Label');
            act(() => (container.querySelector('span') as HTMLElement).click());
        }
        expect(invoke).not.toHaveBeenCalled();
    });

    it('opens safe links through app.openExternal and never navigates the window', () => {
        const container = renderBB('[url=https://www.nexusmods.com/palworld/mods/1]Nexus[/url]');
        const a = container.querySelector('a')!;
        expect(a.getAttribute('href')).toBe('https://www.nexusmods.com/palworld/mods/1');
        expect(a.getAttribute('rel')).toContain('noopener');
        const event = new MouseEvent('click', { bubbles: true, cancelable: true });
        act(() => {
            a.dispatchEvent(event);
        });
        expect(event.defaultPrevented).toBe(true);
        expect(invoke).toHaveBeenCalledWith('app.openExternal', { url: 'https://www.nexusmods.com/palworld/mods/1' });
    });

    it('renders https images lazily without a referrer and constrained width', () => {
        const container = renderBB('[img]https://staticdelivery.nexusmods.com/a.png[/img]');
        const img = container.querySelector('img')!;
        expect(img.getAttribute('src')).toBe('https://staticdelivery.nexusmods.com/a.png');
        expect(img.getAttribute('loading')).toBe('lazy');
        expect(img.getAttribute('referrerpolicy')).toBe('no-referrer');
        expect(img.className).toContain('max-w-full');
    });

    it('never loads images from outside Nexus Mods: one placeholder stands in for a run of them', () => {
        const container = render(
            <SafeBBCode
                pageUrl="https://www.nexusmods.com/palworld/mods/1"
                source={'[img]https://i.imgur.com/a.png[/img]\n[url=https://example.com/page][img]https://cdn.example.com/b.png[/img][/url]\n[img]https://i.imgur.com/c.png[/img] text [img]https://staticdelivery.nexusmods.com/d.png[/img]'}
            />,
        ).container;
        expectInert(container);
        const images = [...container.querySelectorAll('img')].map((img) => img.getAttribute('src'));
        expect(images).toEqual(['https://staticdelivery.nexusmods.com/d.png']);
        const placeholders = container.querySelectorAll('[data-external-images]');
        expect(placeholders).toHaveLength(1);
        expect(placeholders[0]?.textContent).toContain('3 images from other sites');
        expect(placeholders[0]?.textContent).toContain('i.imgur.com, cdn.example.com');
        expect(placeholders[0]?.querySelector('a')?.getAttribute('href')).toBe('https://example.com/page');
    });

    it('names a single external image and offers the mod page', () => {
        const container = render(<SafeBBCode pageUrl="https://www.nexusmods.com/palworld/mods/1" source="[center][img]https://i.imgur.com/a.png[/img][/center]" />).container;
        expect(container.querySelector('img')).toBeNull();
        const placeholder = container.querySelector('[data-external-images]');
        expect(placeholder?.textContent).toContain('Image from another site');
        const view = [...(placeholder?.querySelectorAll('button') ?? [])].find((b) => b.textContent?.includes('View on'));
        act(() => view?.click());
        expect(invoke).toHaveBeenCalledWith('app.openExternal', { url: 'https://www.nexusmods.com/palworld/mods/1' });
    });

    it('renders youtube as an external link, not an embed', () => {
        const container = renderBB('[youtube]dQw4w9WgXcQ[/youtube]');
        expect(container.querySelector('iframe')).toBeNull();
        expect(container.querySelector('a')?.getAttribute('href')).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    });

    it('applies only validated colours and sizes', () => {
        const container = renderBB('[color=#6ec0fd]a[/color][color=orange]b[/color][size=5]c[/size][size=999]d[/size]');
        const spans = [...container.querySelectorAll('span')];
        expect(spans[0]!.style.color).toBe('rgb(110, 192, 253)');
        expect(spans[1]!.style.color).toBe('orange');
        expect(spans[2]!.className).toBe('text-xl');
        expect(spans[3]!.className).toBe('');
    });
});

describe('SafeBBCode: structure and robustness', () => {
    it('renders supported tags', () => {
        const container = renderBB(
            '[b]b[/b][i]i[/i][u]u[/u][s]s[/s][center]c[/center][right]r[/right][heading]h[/heading][quote=Ann]q[/quote][code][b]raw[/b][/code][line][list][*]one[*]two[/list][list=1][*]x[/list][spoiler]hidden[/spoiler]',
        );
        expect(container.querySelector('strong')?.textContent).toBe('b');
        expect(container.querySelector('em')?.textContent).toBe('i');
        expect(container.querySelector('s')?.textContent).toBe('s');
        expect(container.querySelector('h3')?.textContent).toBe('h');
        expect(container.querySelector('blockquote')?.textContent).toContain('Ann');
        expect(container.querySelector('pre code')?.textContent).toBe('[b]raw[/b]');
        expect(container.querySelector('hr')).not.toBeNull();
        expect([...container.querySelectorAll('ul > li')].map((li) => li.textContent)).toEqual(['one', 'two']);
        expect(container.querySelector('ol > li')?.textContent).toBe('x');
        expect(container.querySelector('details summary')).not.toBeNull();
    });

    it('treats <br> as breaks and decodes entities as text', () => {
        const container = renderBB('a<br />b<br>c &amp; d &quot;e&quot; &#39;f&#39; &#x41;');
        expect(container.querySelectorAll('br').length).toBe(2);
        expect(container.textContent).toBe(`abc & d "e" 'f' A`);
    });

    it('renders unknown tags and stray closers as literal text', () => {
        const container = renderBB('[foo]bar[/foo] [/b] [*] [table]x[/table]');
        expect(container.textContent).toBe('[foo]bar[/foo] [/b] [*] [table]x[/table]');
    });

    it('closes unclosed tags without crashing', () => {
        for (const source of ['[b][i][u]text', '[list][*]a[*]b', '[code]never closed', '[url=https://a.com]open', '[quote][quote][quote]', '[b]x[/i]y[/b]', '[/list][list]']) {
            expect(() => renderBB(source)).not.toThrow();
        }
        expect(renderBB('[b][i]x').querySelector('strong em')?.textContent).toBe('x');
    });

    it('closes tags left open inside a list item at the next item', () => {
        const container = renderBB('[list][*][b]one[*]two[*][i][u]three[*]four[/list]after');
        expect([...container.querySelectorAll('ul > li')].map((li) => li.textContent)).toEqual(['one', 'two', 'three', 'four']);
        expect(container.querySelector('li:nth-child(2) strong')).toBeNull();
        expect(container.querySelector('ul')?.nextSibling?.textContent).toBe('after');
        // Items of a nested list stay in that list.
        const nested = renderBB('[list][*]a[list][*]b[*]c[/list][*]d[/list]');
        expect([...nested.querySelectorAll('ul ul > li')].map((li) => li.textContent)).toEqual(['b', 'c']);
        expect(nested.querySelectorAll('ul > li').length).toBe(4);
    });

    it('parses many unclosed raw tags in linear time', () => {
        // Each unclosed [img] used to search to the end again: 200 KB took seconds.
        const source = '[img]x'.repeat(200_000 / 6);
        const started = performance.now();
        const tree = parseBBCode(source);
        expect(performance.now() - started).toBeLessThan(1000);
        expect(tree).toHaveLength(1);
        expect(tree[0]).toMatchObject({ type: 'text' });
        // A closer later in the text is still found for the tags before it.
        expect(parseBBCode('[img]a [img]b [code]c[/code]').some((n) => n.type === 'raw' && n.name === 'code')).toBe(true);
    });

    it('caps the parsed length', () => {
        const text = parseBBCode('a'.repeat(MAX_BBCODE_LENGTH + 10));
        expect(text[0]).toMatchObject({ type: 'text' });
        expect((text[0] as { text: string }).text).toHaveLength(MAX_BBCODE_LENGTH);
    });

    it('bounds nesting depth', () => {
        const deep = '[b]'.repeat(5000) + 'core' + '[/b]'.repeat(5000);
        const tree = parseBBCode(deep);
        let depth = 0;
        let node = tree[0];
        while (node && node.type === 'tag') {
            depth++;
            node = node.children[0];
        }
        expect(depth).toBe(MAX_DEPTH);
        expect(() => renderBB(deep)).not.toThrow();
    });

    it('survives random tag soup', () => {
        const pieces = ['[b]', '[/b]', '[i]', '[/i]', '[url=https://a.com]', '[url]', '[/url]', '[list]', '[*]', '[/list]', '[quote=x]', '[/quote]', '[code]', '[/code]', '[img]', '[/img]', '[size=3]', '[/size]', '[color=red]', '[/color]', '<br>', '\n', '&amp;', 'text', '[', ']', '=', '"'];
        let seed = 42;
        const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
        for (let run = 0; run < 150; run++) {
            const source = Array.from({ length: 80 }, () => pieces[Math.floor(rand() * pieces.length)]).join('');
            const container = renderBB(source);
            expectInert(container);
            cleanup();
        }
    });

    it('renders a 200 KB description in reasonable time', () => {
        const block =
            '[size=5][b]Section[/b][/size]\n[list]\n[*][color=#ffcc00]Item[/color] with [url=https://www.nexusmods.com]a link[/url]\n[*][i]Italic[/i] &amp; text\n[/list]\n[quote]Quoted text that goes on for a while[/quote]\n[img]https://staticdelivery.nexusmods.com/x.png[/img]\n';
        const source = block.repeat(Math.ceil(200_000 / block.length));
        expect(source.length).toBeGreaterThanOrEqual(200_000);
        const started = performance.now();
        const container = renderBB(source);
        const elapsed = performance.now() - started;
        expect(container.querySelectorAll('li').length).toBeGreaterThan(1000);
        expect(elapsed).toBeLessThan(3000);
    });
});

describe('SafeMarkdown', () => {
    it('drops raw HTML and unsafe links/images', () => {
        const { container } = render(
            <SafeMarkdown
                source={'# Title\n\n<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[bad](javascript:alert(1)) [file](file:///c:/x) [data](data:text/html,x)\n\n![insecure](http://x.com/a.png) ![js](javascript:alert(1))\n\n[good](https://example.com) ![elsewhere](https://example.com/a.png) ![ok](https://staticdelivery.nexusmods.com/a.png)'}
            />,
        );
        expectInert(container);
        expect(container.querySelector('h1')?.textContent).toBe('Title');
        const links = [...container.querySelectorAll('a')];
        expect(links.map((a) => a.getAttribute('href'))).toEqual(['https://example.com/']);
        // Pictures load from Nexus Mods only, as in SafeBBCode (and as the CSP allows).
        expect([...container.querySelectorAll('img')].map((i) => i.getAttribute('src'))).toEqual(['https://staticdelivery.nexusmods.com/a.png']);
        expect(container.textContent).toContain('bad');
    });
});

describe('PlainText and helpers', () => {
    it('renders text only and strips bidi overrides', () => {
        const rlo = String.fromCharCode(0x202e);
        const { container } = render(<PlainText text={`<b>x</b>${rlo}gpj.exe`} />);
        expect(container.querySelector('b')).toBeNull();
        expect(container.textContent).toBe('<b>x</b>gpj.exe');
    });

    it('decodes entities without producing control characters', () => {
        expect(decodeEntities('&#0;&#xD800;&lt;ok&gt;')).toBe('<ok>');
    });

    it('drops bidi controls written as entities', () => {
        expect(decodeEntities('a&#x202E;b&#8238;c&#x2066;d&#x200F;e')).toBe('abcde');
        expect(renderBB('[url=https://a.com]&#x202E;gpj.exe[/url]').textContent).toBe('gpj.exe');
    });

    it('takes bidi and control characters out of a description: its text, a quote’s name, a spoiler’s title, code', () => {
        const rlo = String.fromCharCode(0x202e);
        const lri = String.fromCharCode(0x2066);
        const bell = String.fromCharCode(0x07);
        const c1 = String.fromCharCode(0x9b);
        const bad = `${rlo}${lri}${bell}${c1}`;
        const container = renderBB(`plain${bad}text [quote=Ad${bad}min]said[/quote] [spoiler=Open${bad}Me]in${bad}side[/spoiler] [code]co${bad}de[/code] &#7;&#x9b;&#x2066;end`);
        const text = container.textContent ?? '';
        for (const ch of bad) expect(text.includes(ch), `U+${ch.codePointAt(0)?.toString(16)}`).toBe(false);
        expect(text).toContain('plaintext');
        expect(text).toContain('Admin');
        expect(container.querySelector('summary')?.textContent).toBe('OpenMe');
        expect(container.querySelector('code')?.textContent).toBe('code');
        expect(text.trimEnd().endsWith('end')).toBe(true);
        // Tabs and line breaks are text.
        expect(stripUnsafeChars('a\tb\nc')).toBe('a\tb\nc');
    });
});
