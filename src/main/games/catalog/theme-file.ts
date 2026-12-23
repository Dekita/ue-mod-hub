/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/catalog/theme-file.ts
* 
* Reads plain colour variables from a game's theme CSS file and discards anything unsafe.
* 
* Reads the colours out of a game's theme file (the classic `:root { --dek-…: <colour>; }` format).
* Electron-free. Only plain colour values survive: no url(), var(), keywords or other text.
* 
*/

export const MAX_THEME_FILE_BYTES = 64 * 1024;
export const MAX_THEME_VARS = 200;
const MAX_VALUE_LENGTH = 64;

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FUNCTION = /^(rgba?|hsla?)\(([^()]*)\)$/i;
const NUMBER = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:%|deg)?$/i;

/** True for `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, and rgb()/rgba()/hsl()/hsla() with numeric arguments only. */
export function isPlainColour(value: string): boolean {
    if (value.length > MAX_VALUE_LENGTH) return false;
    if (HEX.test(value)) return true;
    const match = FUNCTION.exec(value);
    if (!match) return false;
    const inner = match[2]!.trim();
    if (!/^[\d\s.,%/+\-deg]*$/i.test(inner)) return false;
    const parts = inner.split(/\s*[,/]\s*|\s+/).filter((p) => p !== '');
    return (parts.length === 3 || parts.length === 4) && parts.every((p) => NUMBER.test(p));
}

export interface ParsedTheme {
    vars: Record<string, string>;
    /** Declarations that were dropped (name only), for the log. */
    dropped: string[];
}

/** `text` with each comment replaced by a space; one that is never closed runs to the end. */
function withoutComments(text: string): string {
    let out = '';
    let at = 0;
    for (;;) {
        const open = text.indexOf('/*', at);
        if (open < 0) return out + text.slice(at);
        out += `${text.slice(at, open)} `;
        const close = text.indexOf('*/', open + 2);
        if (close < 0) return out;
        at = close + 2;
    }
}

const isNameChar = (code: number): boolean => (code >= 48 && code <= 57) || (code >= 97 && code <= 122);
const isSpace = (code: number): boolean => code === 32 || (code >= 9 && code <= 13);
const PREFIX = '--dek-';
const HYPHEN = 45;

/**
 * Every `--dek-<name> : <value>` that ends in ";" or at a "}", in order. The text is read once, front to
 * back, with no going back over it: a theme file is someone else's, and a pattern that retries would
 * let a short file keep the app busy for seconds.
 */
function* declarations(text: string): Generator<{ name: string; value: string }> {
    // Only A-Z lower-cased (names are plain letters), so a position is the same in both.
    const lower = text.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
    const length = text.length;
    let at = 0;
    while (at < length) {
        const start = lower.indexOf(PREFIX, at);
        if (start < 0) return;
        // The name: runs of letters and digits joined by single hyphens.
        let end = start + PREFIX.length;
        const nameStart = end;
        for (;;) {
            const runStart = end;
            while (end < length && isNameChar(lower.charCodeAt(end))) end++;
            if (end === runStart) break;
            if (lower.charCodeAt(end) !== HYPHEN || !isNameChar(lower.charCodeAt(end + 1))) break;
            end++;
        }
        // Whatever this declaration turns out to be, nothing before `end` can start another one.
        at = Math.max(end, start + 1);
        if (end === nameStart) continue;
        const name = lower.slice(nameStart, end);
        while (end < length && isSpace(lower.charCodeAt(end))) end++;
        at = Math.max(end, at);
        if (lower[end] !== ':') continue;
        const valueStart = end + 1;
        let stop = valueStart;
        while (stop < length && text[stop] !== ';' && text[stop] !== '{' && text[stop] !== '}') stop++;
        // Cut off by a "{" or the end of the file: not a declaration, and neither is anything inside it.
        at = stop;
        if (stop >= length || text[stop] === '{') continue;
        if (text[stop] === ';') at = stop + 1;
        yield { name, value: text.slice(valueStart, stop) };
    }
}

/** Extracts `--dek-<name>: <colour>;` declarations. Later declarations of the same name win. */
export function parseThemeFile(text: string): ParsedTheme {
    const vars: Record<string, string> = {};
    const dropped: string[] = [];
    let count = 0;
    for (const declaration of declarations(withoutComments(text.slice(0, MAX_THEME_FILE_BYTES)))) {
        const name = `${PREFIX}${declaration.name}`;
        const value = declaration.value.replace(/\s+/g, ' ').trim();
        if (name.length > 64 || !isPlainColour(value)) {
            dropped.push(name);
            continue;
        }
        if (!(name in vars)) {
            if (count >= MAX_THEME_VARS) {
                dropped.push(name);
                continue;
            }
            count++;
        }
        vars[name] = value;
    }
    return { vars, dropped };
}
