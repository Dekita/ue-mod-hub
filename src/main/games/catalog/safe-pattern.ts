/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/catalog/safe-pattern.ts
*
* Matches the patterns a game config carries (pathPattern, a GitHub source's asset, a part's detect
* file) without handing them to the JavaScript regex engine.
*
* A config is written by someone else, and a regular expression of theirs run by `RegExp` can take
* minutes on a short text (it backtracks). Here the pattern is read into a state machine that is walked
* once over the text, so the time is at most (size of the pattern) x (length of the text), whatever the
* pattern is. The usual syntax is understood, always case-insensitive: literals, ".", classes ("[a-z]",
* "\d", "\w", "\s"), groups, "|", "^", "$" and the quantifiers "*", "+", "?", "{n}", "{n,}", "{n,m}".
* What a state machine can not do is refused: back-references, look-ahead and look-behind, "\b".
* Electron-free.
*
*/

/** Longest pattern taken. */
export const MAX_PATTERN_LENGTH = 200;
/** Longest text a pattern is run on; a longer one never matches. */
export const MAX_SUBJECT_LENGTH = 4096;
/** Most states a pattern may need ("{n,m}" repeats its content that many times). */
const MAX_STATES = 1000;
/** Most steps spent building one pattern: stops repeats of nothing ("(){1000}") that add no states. */
const MAX_BUILD_STEPS = 20_000;
const MAX_REPEAT = 1000;

/** Why a pattern was refused, in words for the config's author. */
export class PatternError extends Error {}

type CharTest = (code: number) => boolean;

type Node =
    | { type: 'char'; test: CharTest }
    | { type: 'start' }
    | { type: 'end' }
    | { type: 'seq'; items: Node[] }
    | { type: 'alt'; options: Node[] }
    | { type: 'repeat'; node: Node; min: number; max: number };

const code = (char: string): number => char.charCodeAt(0);
const isDigit: CharTest = (c) => c >= 48 && c <= 57;
const isWord: CharTest = (c) => isDigit(c) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
const isSpace: CharTest = (c) =>
    (c >= 9 && c <= 13) || c === 32 || c === 0xa0 || c === 0x1680 || (c >= 0x2000 && c <= 0x200a) || c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000 || c === 0xfeff;
const isLineEnd: CharTest = (c) => c === 10 || c === 13 || c === 0x2028 || c === 0x2029;
const not = (test: CharTest): CharTest => (c) => !test(c);

/** The other cases of a character (itself when it has none), so matching ignores case. */
function caseForms(c: number): number[] {
    const char = String.fromCharCode(c);
    const forms = [c];
    for (const other of [char.toLowerCase(), char.toUpperCase()]) {
        if (other.length === 1 && other.charCodeAt(0) !== c) forms.push(other.charCodeAt(0));
    }
    return forms;
}

const literal = (c: number): CharTest => {
    const forms = caseForms(c);
    return (input) => input === c || forms.includes(input) || caseForms(input).includes(c);
};

const CLASS_ESCAPES: Record<string, CharTest> = { d: isDigit, D: not(isDigit), w: isWord, W: not(isWord), s: isSpace, S: not(isSpace) };
const CONTROL_ESCAPES: Record<string, number> = { t: 9, n: 10, v: 11, f: 12, r: 13, '0': 0 };

class Parser {
    private pos = 0;

    constructor(private readonly source: string) {}

    parse(): Node {
        const node = this.alternatives();
        if (this.pos < this.source.length) throw new PatternError('has a ")" without a "("');
        return node;
    }

    private peek(): string {
        return this.source[this.pos] ?? '';
    }

    private alternatives(): Node {
        const options = [this.sequence()];
        while (this.peek() === '|') {
            this.pos++;
            options.push(this.sequence());
        }
        return options.length === 1 ? options[0]! : { type: 'alt', options };
    }

    private sequence(): Node {
        const items: Node[] = [];
        while (this.pos < this.source.length && this.peek() !== '|' && this.peek() !== ')') items.push(this.quantified());
        return { type: 'seq', items };
    }

    private quantified(): Node {
        const atom = this.atom();
        const bounds = this.quantifier();
        if (!bounds) return atom;
        if (atom.type === 'start' || atom.type === 'end') throw new PatternError('"^" and "$" can not be repeated');
        // "*?" and the like: which match is preferred makes no difference to whether there is one.
        if (this.peek() === '?') this.pos++;
        return { type: 'repeat', node: atom, min: bounds.min, max: bounds.max };
    }

    private quantifier(): { min: number; max: number } | null {
        const char = this.peek();
        if (char === '*' || char === '+' || char === '?') {
            this.pos++;
            return { min: char === '+' ? 1 : 0, max: char === '?' ? 1 : Infinity };
        }
        if (char !== '{') return null;
        const match = /^\{(\d{1,4})(?:(,)(\d{1,4})?)?\}/.exec(this.source.slice(this.pos, this.pos + 12));
        // Not a count: the "{" is a plain character, read as the next atom.
        if (!match) return null;
        const min = Number(match[1]);
        const max = match[2] ? (match[3] !== undefined ? Number(match[3]) : Infinity) : min;
        if (min > MAX_REPEAT || (max !== Infinity && max > MAX_REPEAT)) throw new PatternError(`repeats more than ${MAX_REPEAT} times`);
        if (max < min) throw new PatternError('has a "{n,m}" with m smaller than n');
        this.pos += match[0].length;
        return { min, max };
    }

    private atom(): Node {
        const char = this.source[this.pos++]!;
        switch (char) {
            case '(': {
                if (this.peek() === '?') {
                    if (this.source[this.pos + 1] !== ':') throw new PatternError('uses look-ahead, look-behind or a named group, which are not supported');
                    this.pos += 2;
                }
                const inner = this.alternatives();
                if (this.peek() !== ')') throw new PatternError('has a "(" without a ")"');
                this.pos++;
                return inner;
            }
            case '[':
                return { type: 'char', test: this.charClass() };
            case '.':
                return { type: 'char', test: not(isLineEnd) };
            case '^':
                return { type: 'start' };
            case '$':
                return { type: 'end' };
            case '*':
            case '+':
            case '?':
                throw new PatternError(`has a "${char}" with nothing to repeat`);
            case '{':
                // A count with nothing before it; any other "{" is a plain character.
                if (/^\{\d+(?:,\d*)?\}/.test(this.source.slice(this.pos - 1, this.pos + 11))) throw new PatternError('has a "{n}" with nothing to repeat');
                return { type: 'char', test: literal(code(char)) };
            case '\\': {
                const escaped = this.escape(false);
                return { type: 'char', test: typeof escaped === 'number' ? literal(escaped) : escaped };
            }
            default:
                return { type: 'char', test: literal(code(char)) };
        }
    }

    /** What follows a "\": one character, or a set ("\d"). */
    private escape(inClass: boolean): number | CharTest {
        const char = this.source[this.pos++];
        if (char === undefined) throw new PatternError('ends with a "\\"');
        const set = CLASS_ESCAPES[char];
        if (set) return set;
        if (char === 'b' && inClass) return 8;
        if (char === 'b' || char === 'B') throw new PatternError('uses "\\b", which is not supported');
        if (char >= '1' && char <= '9') throw new PatternError('uses a back-reference, which is not supported');
        const control = CONTROL_ESCAPES[char];
        if (control !== undefined) return control;
        if (char === 'x' || char === 'u') {
            const length = char === 'x' ? 2 : 4;
            const hex = this.source.slice(this.pos, this.pos + length);
            if (!new RegExp(`^[0-9a-fA-F]{${length}}$`).test(hex)) throw new PatternError(`has a "\\${char}" that is not followed by ${length} hex digits`);
            this.pos += length;
            return parseInt(hex, 16);
        }
        if (/[A-Za-z]/.test(char)) throw new PatternError(`uses "\\${char}", which is not supported`);
        return code(char);
    }

    private charClass(): CharTest {
        const negated = this.peek() === '^';
        if (negated) this.pos++;
        const tests: CharTest[] = [];
        const ranges: [number, number][] = [];
        const add = (item: number | CharTest): void => {
            if (typeof item === 'number') ranges.push([item, item]);
            else tests.push(item);
        };
        const item = (): number | CharTest => {
            const char = this.source[this.pos++];
            if (char === undefined) throw new PatternError('has a "[" without a "]"');
            return char === '\\' ? this.escape(true) : code(char);
        };
        for (;;) {
            if (this.pos >= this.source.length) throw new PatternError('has a "[" without a "]"');
            if (this.peek() === ']') break;
            const from = item();
            if (this.peek() === '-' && this.source[this.pos + 1] !== undefined && this.source[this.pos + 1] !== ']') {
                this.pos++;
                const to = item();
                if (typeof from === 'number' && typeof to === 'number') {
                    if (to < from) throw new PatternError('has a range in "[…]" that is out of order');
                    ranges.push([from, to]);
                    continue;
                }
                // "[\d-x]": the "-" is a plain character.
                add(from);
                add(code('-'));
                add(to);
                continue;
            }
            add(from);
        }
        this.pos++;
        const inRanges = (c: number): boolean => ranges.some(([from, to]) => c >= from && c <= to);
        const inside: CharTest = (c) => tests.some((test) => test(c)) || caseForms(c).some(inRanges);
        return negated ? not(inside) : inside;
    }
}

const CHAR = 0;
const SPLIT = 1;
const AT_START = 2;
const AT_END = 3;
const MATCH = 4;

interface State {
    kind: number;
    test?: CharTest;
    /** The state after this one; for a SPLIT, the first of its two ways on. */
    out: number;
    /** The second way on of a SPLIT. */
    other: number;
}

class Machine {
    readonly states: State[] = [];
    private steps = 0;

    add(state: State): number {
        if (this.states.length >= MAX_STATES) throw new PatternError('is too complex');
        this.states.push(state);
        return this.states.length - 1;
    }

    /** Adds the states of `node`, which lead on to `next`, and returns the state it starts at. */
    build(node: Node, next: number): number {
        if (++this.steps > MAX_BUILD_STEPS) throw new PatternError('is too complex');
        switch (node.type) {
            case 'char':
                return this.add({ kind: CHAR, test: node.test, out: next, other: -1 });
            case 'start':
                return this.add({ kind: AT_START, out: next, other: -1 });
            case 'end':
                return this.add({ kind: AT_END, out: next, other: -1 });
            case 'seq': {
                let start = next;
                for (let i = node.items.length - 1; i >= 0; i--) start = this.build(node.items[i]!, start);
                return start;
            }
            case 'alt': {
                let start = this.build(node.options[node.options.length - 1]!, next);
                for (let i = node.options.length - 2; i >= 0; i--) start = this.add({ kind: SPLIT, out: this.build(node.options[i]!, next), other: start });
                return start;
            }
            case 'repeat': {
                let start = next;
                if (node.max === Infinity) {
                    const loop = this.add({ kind: SPLIT, out: -1, other: next });
                    this.states[loop]!.out = this.build(node.node, loop);
                    start = loop;
                } else {
                    for (let i = node.min; i < node.max; i++) start = this.add({ kind: SPLIT, out: this.build(node.node, start), other: next });
                }
                for (let i = 0; i < node.min; i++) start = this.build(node.node, start);
                return start;
            }
        }
    }
}

export interface SafePattern {
    /** True when the pattern matches somewhere in `text` (as `RegExp.test` with the "i" flag would). */
    test(text: string): boolean;
}

function compile(source: string): SafePattern {
    if (source.length > MAX_PATTERN_LENGTH) throw new PatternError(`is longer than ${MAX_PATTERN_LENGTH} characters`);
    const machine = new Machine();
    const accept = machine.add({ kind: MATCH, out: -1, other: -1 });
    const first = machine.build(new Parser(source).parse(), accept);
    const states = machine.states;

    return {
        test(text) {
            if (text.length > MAX_SUBJECT_LENGTH) return false;
            const length = text.length;
            // seen[s] === stamp: state s is already on the list being filled.
            const seen = new Int32Array(states.length).fill(-1);
            let current: number[] = [];
            let upcoming: number[] = [];
            const pending: number[] = [];
            let matched = false;
            /** Puts `from` on `list`, following every way on that takes no character at position `at`. */
            const reach = (list: number[], from: number, at: number, stamp: number): void => {
                pending.push(from);
                while (pending.length > 0) {
                    const index = pending.pop()!;
                    if (seen[index] === stamp) continue;
                    seen[index] = stamp;
                    const state = states[index]!;
                    if (state.kind === SPLIT) pending.push(state.other, state.out);
                    else if (state.kind === AT_START) {
                        if (at === 0) pending.push(state.out);
                    } else if (state.kind === AT_END) {
                        if (at === length) pending.push(state.out);
                    } else if (state.kind === MATCH) matched = true;
                    else list.push(index);
                }
            };
            for (let at = 0; at <= length; at++) {
                // A match may begin anywhere.
                reach(current, first, at, at);
                if (matched) return true;
                if (at === length) break;
                const char = text.charCodeAt(at);
                upcoming = [];
                for (const index of current) {
                    const state = states[index]!;
                    if (state.test!(char)) reach(upcoming, state.out, at + 1, at + 1);
                }
                if (matched) return true;
                current = upcoming;
            }
            return false;
        },
    };
}

const compiled = new Map<string, SafePattern>();
const MAX_REMEMBERED = 200;

/** The matcher for a config's pattern. Throws a PatternError for one that is not supported. */
export function safePattern(source: string): SafePattern {
    let pattern = compiled.get(source);
    if (!pattern) {
        pattern = compile(source);
        if (compiled.size >= MAX_REMEMBERED) compiled.clear();
        compiled.set(source, pattern);
    }
    return pattern;
}

/** Why `source` can not be used as a pattern ("is too complex", "uses a back-reference…"), or null when it can. */
export function patternProblem(source: string): string | null {
    try {
        safePattern(source);
        return null;
    } catch (error) {
        if (error instanceof PatternError) return error.message;
        throw error;
    }
}

/** `safePattern(source).test(text)`; false for a pattern that is not supported. */
export function patternMatches(source: string, text: string): boolean {
    try {
        return safePattern(source).test(text);
    } catch {
        return false;
    }
}

/**
 * True when `name` matches `glob`, where "*" stands for any run of characters and everything else is
 * itself, ignoring case. Never slower than (length of the glob) x (length of the name).
 */
export function wildcardMatches(glob: string, name: string): boolean {
    const pattern = glob.toLowerCase();
    const text = name.toLowerCase();
    let p = 0;
    let t = 0;
    let star = -1;
    let resume = 0;
    while (t < text.length) {
        if (p < pattern.length && pattern[p] === '*') {
            star = p++;
            resume = t;
        } else if (p < pattern.length && pattern[p] === text[t]) {
            p++;
            t++;
        } else if (star >= 0) {
            p = star + 1;
            t = ++resume;
        } else {
            return false;
        }
    }
    while (pattern[p] === '*') p++;
    return p === pattern.length;
}
