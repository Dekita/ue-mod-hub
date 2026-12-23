/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/safe/bbcode.ts
* 
* Minimal BBCode parser for Nexus Mods descriptions. Produces a plain AST (no HTML strings);
* SafeBBCode turns it into React elements. Pure and synchronous so it can be unit tested.
* 
* Rules:
*  - Known tags only; anything else stays literal text.
*  - Closing tags without an opener are literal text; unclosed tags are closed at the end.
*  - Nesting deeper than MAX_DEPTH is rendered as literal text (bounded recursion).
*  - `<br>` is a line break; HTML entities are decoded into text (React escapes them again).
*  - code / img / youtube / [url]x[/url] take their content verbatim.
* 
*/
import { decodeEntities } from './entities';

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

/**
 * A `<br>`, a line break, or the start of a tag: `[name]`, `[/name]` or `[name=`. The parameter
 * after the `=` is read by hand (see tokenizer): as part of the pattern, every `[x=` with no `]`
 * on its line was scanned to the end of that line again, which is quadratic on a description full
 * of them and froze the window.
 */
const HEAD = /\[(\/)?([a-z*]{1,10}[1-6]?)(?:(\])|=)|<br\s*\/?>|\r?\n/gi;

export interface BBToken {
    index: number;
    /** Source text of the whole token. */
    whole: string;
    slash: boolean;
    /** Tag name as written; empty for a `<br>` or a line break. */
    name: string;
    /** Text between `=` and `]` as written; undefined without an `=`. */
    param: string | undefined;
}

/** Finds `ch` at or after a position, remembering the answer so a run of lookups walks the source once. */
function finder(source: string, ch: string): (from: number) => number {
    let asked = -1;
    let found = -1;
    return (from) => {
        if (asked !== -1 && from >= asked && (found === -1 || found >= from)) return found;
        asked = from;
        found = source.indexOf(ch, from);
        return found;
    };
}

/**
 * Reads the tokens of a source: the returned function gives the first token at or after a position,
 * or null. A parameter is everything up to the first `]` on the same line (quotes included);
 * a `[name=` with no `]` on its line is not a token.
 */
export function tokenizer(source: string): (from: number) => BBToken | null {
    const nextClose = finder(source, ']');
    const nextBreak = finder(source, '\n');
    const head = new RegExp(HEAD.source, HEAD.flags);
    return (from) => {
        head.lastIndex = from;
        let match: RegExpExecArray | null;
        while ((match = head.exec(source)) !== null) {
            const [text, slash, name, closed] = match;
            if (text[0] !== '[' || closed) return { index: match.index, whole: text, slash: Boolean(slash), name: name ?? '', param: undefined };
            const paramStart = match.index + text.length;
            const close = nextClose(paramStart);
            const lineEnd = nextBreak(paramStart);
            if (close !== -1 && (lineEnd === -1 || close < lineEnd)) {
                return { index: match.index, whole: source.slice(match.index, close + 1), slash: Boolean(slash), name: name ?? '', param: source.slice(paramStart, close) };
            }
        }
        return null;
    };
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

/** Longest source parsed; Nexus caps descriptions far below this, so only junk is cut. */
export const MAX_BBCODE_LENGTH = 500_000;

export function parseBBCode(input: string): BBNode[] {
    const source = typeof input === 'string' ? input.slice(0, MAX_BBCODE_LENGTH) : '';
    const lower = source.toLowerCase();
    /**
     * Per closing tag, the position from which it is known not to occur. Without it every unclosed
     * `[img]` would search to the end again: quadratic on a description full of them.
     */
    const noCloserFrom = new Map<string, number>();
    const findCloser = (closeTag: string, from: number): number => {
        const missing = noCloserFrom.get(closeTag);
        if (missing !== undefined && from >= missing) return -1;
        const end = lower.indexOf(closeTag, from);
        if (end === -1) noCloserFrom.set(closeTag, Math.min(from, missing ?? from));
        return end;
    };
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

    const nextToken = tokenizer(source);
    let cursor = 0;
    let token: BBToken | null;
    while ((token = nextToken(cursor)) !== null) {
        const { whole, slash, name: rawName, param: rawParam } = token;
        const start = token.index;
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

        const lowered = rawName.toLowerCase();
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
            const end = findCloser(closeTag, cursor);
            if (end === -1) {
                pushText(whole);
                continue;
            }
            current().push({ type: 'raw', name: name as RawTag, param, content: decodeEntities(source.slice(cursor, end)) });
            cursor = end + closeTag.length;
            continue;
        }

        if (name === '*') {
            // A list item closes the previous item and anything left open inside it, so one
            // unclosed tag cannot swallow the rest of the list; outside a list it is literal text.
            const list = findOpen(stack, 'list');
            if (list === -1) {
                pushText(whole);
                continue;
            }
            stack.length = list + 1;
        }

        if (!CONTAINER.has(name) || stack.length >= MAX_DEPTH) {
            pushText(whole);
            continue;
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
