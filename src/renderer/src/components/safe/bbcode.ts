/**
 * Minimal BBCode parser for Nexus Mods descriptions. Produces a plain AST (no HTML strings);
 * SafeBBCode turns it into React elements. Pure and synchronous so it can be unit tested.
 *
 * Rules:
 *  - Known tags only; anything else stays literal text.
 *  - Closing tags without an opener are literal text; unclosed tags are closed at the end.
 *  - Nesting deeper than MAX_DEPTH is rendered as literal text (bounded recursion).
 *  - `<br>` is a line break; HTML entities are decoded into text (React escapes them again).
 *  - code / img / youtube / [url]x[/url] take their content verbatim.
 */

export type BBNode =
    | { type: 'text'; text: string }
    | { type: 'br' }
    | { type: 'hr' }
    | { type: 'tag'; name: ContainerTag; param: string | null; children: BBNode[] }
    | { type: 'raw'; name: RawTag; param: string | null; content: string };

export type ContainerTag =
    | 'b'
    | 'i'
    | 'u'
    | 's'
    | 'size'
    | 'color'
    | 'font'
    | 'center'
    | 'left'
    | 'right'
    | 'url'
    | 'list'
    | '*'
    | 'quote'
    | 'heading'
    | 'spoiler';
export type RawTag = 'code' | 'img' | 'youtube' | 'url';

const ALIASES: Record<string, string> = { strike: 's', line: 'hr', email: 'url', h1: 'heading', h2: 'heading', h3: 'heading' };
const CONTAINER = new Set<string>(['b', 'i', 'u', 's', 'size', 'color', 'font', 'center', 'left', 'right', 'url', 'list', '*', 'quote', 'heading', 'spoiler']);
const RAW = new Set<string>(['code', 'img', 'youtube']);

export const MAX_DEPTH = 24;

const TOKEN = /\[(\/)?([a-z*]{1,10}[1-6]?)(?:=("[^"\]\n]*"|'[^'\]\n]*'|[^\]\n]*))?\]|<br\s*\/?>|\r?\n/gi;

// ─────────────────────────── entities ───────────────────────────

const NAMED_ENTITIES: Record<string, string> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: String.fromCharCode(0xa0),
    ndash: '–',
    mdash: '—',
    hellip: '…',
    copy: '©',
    reg: '®',
    trade: '™',
    laquo: '«',
    raquo: '»',
    lsquo: '‘',
    rsquo: '’',
    ldquo: '“',
    rdquo: '”',
    bull: '•',
    middot: '·',
    deg: '°',
    times: '×',
    euro: '€',
    pound: '£',
};

/** Decodes HTML entities into plain text. Never produces markup: the result is rendered as text. */
export function decodeEntities(text: string): string {
    if (!text.includes('&')) return text;
    return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (match, body: string) => {
        if (body[0] === '#') {
            const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
            // Drop NUL, surrogates and out-of-range code points.
            if (!Number.isFinite(code) || code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return '';
            return String.fromCodePoint(code);
        }
        return NAMED_ENTITIES[body.toLowerCase()] ?? match;
    });
}

function cleanParam(raw: string | undefined): string | null {
    if (raw === undefined) return null;
    let value = raw.trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1).trim();
    return value.length ? decodeEntities(value) : null;
}

// ──────────────────────────── parser ────────────────────────────

interface Frame {
    name: ContainerTag;
    node: Extract<BBNode, { type: 'tag' }>;
    /** Source text of the opening tag. */
    raw: string;
}

export function parseBBCode(input: string): BBNode[] {
    const source = typeof input === 'string' ? input : '';
    const lower = source.toLowerCase();
    // Nexus HTML-ish descriptions use <br /> for breaks; raw newlines there are just formatting.
    const newlinesAreBreaks = !/<br\s*\/?>/i.test(source);

    const root: BBNode[] = [];
    const stack: Frame[] = [];
    const current = () => (stack.length ? stack[stack.length - 1]!.node.children : root);

    const pushText = (text: string) => {
        if (!text) return;
        const target = current();
        const last = target[target.length - 1];
        if (last && last.type === 'text') last.text += text;
        else target.push({ type: 'text', text });
    };

    TOKEN.lastIndex = 0;
    let cursor = 0;
    let match: RegExpExecArray | null;
    while ((match = TOKEN.exec(source)) !== null) {
        const [whole, slash, rawName, rawParam] = match;
        const start = match.index;
        if (start > cursor) pushText(decodeEntities(source.slice(cursor, start)));
        cursor = start + whole.length;

        if (whole[0] === '<') {
            current().push({ type: 'br' });
            continue;
        }
        if (whole[0] === '\n' || whole[0] === '\r') {
            if (newlinesAreBreaks) current().push({ type: 'br' });
            else pushText(' ');
            continue;
        }

        const lowered = (rawName ?? '').toLowerCase();
        const name = ALIASES[lowered] ?? lowered;

        if (slash) {
            const index = findOpen(stack, name);
            if (index === -1) pushText(whole);
            else stack.length = index;
            continue;
        }

        if (name === 'hr') {
            current().push({ type: 'hr' });
            continue;
        }

        const param = cleanParam(rawParam);
        const isRawUrl = name === 'url' && param === null;
        if (RAW.has(name) || isRawUrl) {
            const closeTag = `[/${lowered}]`;
            const end = lower.indexOf(closeTag, cursor);
            if (end === -1) {
                pushText(whole);
                continue;
            }
            current().push({ type: 'raw', name: name as RawTag, param, content: decodeEntities(source.slice(cursor, end)) });
            cursor = end + closeTag.length;
            TOKEN.lastIndex = cursor;
            continue;
        }

        if (!CONTAINER.has(name) || stack.length >= MAX_DEPTH) {
            pushText(whole);
            continue;
        }

        if (name === '*') {
            // A list item closes the previous item; outside a list it is literal text.
            const top = stack[stack.length - 1];
            if (top?.name === '*') stack.pop();
            if (stack[stack.length - 1]?.name !== 'list') {
                pushText(whole);
                continue;
            }
        }

        const node: Extract<BBNode, { type: 'tag' }> = { type: 'tag', name: name as ContainerTag, param, children: [] };
        current().push(node);
        stack.push({ name: name as ContainerTag, node, raw: whole });
    }
    if (cursor < source.length) pushText(decodeEntities(source.slice(cursor)));
    return root;
}

/** Index in the stack of the nearest open tag with this name, or -1. `[/list]` also closes an open item. */
function findOpen(stack: Frame[], name: string): number {
    for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i]!.name === name) return i;
    }
    return -1;
}

// ─────────────────────────── validators ─────────────────────────

const NAMED_COLORS = new Set([
    'black', 'white', 'red', 'green', 'blue', 'yellow', 'orange', 'purple', 'pink', 'gray', 'grey', 'silver', 'gold',
    'cyan', 'magenta', 'lime', 'teal', 'navy', 'maroon', 'olive', 'aqua', 'fuchsia', 'brown', 'violet', 'indigo',
    'crimson', 'coral', 'salmon', 'khaki', 'turquoise', 'tomato', 'orchid', 'plum', 'tan', 'beige', 'lavender',
    'darkred', 'darkgreen', 'darkblue', 'darkorange', 'darkviolet', 'lightblue', 'lightgreen', 'skyblue', 'royalblue',
    'steelblue', 'dodgerblue', 'deepskyblue', 'limegreen', 'forestgreen', 'seagreen', 'springgreen', 'chartreuse',
    'goldenrod', 'firebrick', 'hotpink', 'deeppink', 'mediumpurple', 'slateblue', 'slategray', 'dimgray', 'lightgray',
]);

/** A CSS colour value that is safe to put in a style object, or null. */
export function safeColor(param: string | null): string | null {
    if (!param) return null;
    const value = param.trim().toLowerCase();
    if (/^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(value)) return value;
    if (NAMED_COLORS.has(value)) return value;
    return null;
}

/** BBCode size → 1..7 step, or null to ignore. Accepts 1-7, "12px", "14pt". */
export function sizeStep(param: string | null): number | null {
    if (!param) return null;
    const m = /^(\d{1,3})(px|pt)?$/i.exec(param.trim());
    if (!m) return null;
    const n = Number(m[1]);
    if (!m[2]) return n >= 1 && n <= 7 ? n : null;
    const px = m[2].toLowerCase() === 'pt' ? n * 1.333 : n;
    if (px <= 11) return 1;
    if (px <= 13) return 2;
    if (px <= 15) return 3;
    if (px <= 18) return 4;
    if (px <= 22) return 5;
    if (px <= 28) return 6;
    return 7;
}
