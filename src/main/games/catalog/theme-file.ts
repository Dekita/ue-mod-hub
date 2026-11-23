/**
 * Reads the colours out of a game's theme file (the classic `:root { --dek-…: <colour>; }` format).
 * Electron-free. Only plain colour values survive: no url(), var(), keywords or other text.
 */

export const MAX_THEME_FILE_BYTES = 64 * 1024;
export const MAX_THEME_VARS = 200;
const MAX_VALUE_LENGTH = 64;

const DECLARATION = /--dek-([a-z0-9]+(?:-[a-z0-9]+)*)\s*:\s*([^;{}]*?)\s*(?:;|(?=\}))/gi;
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

/** Extracts `--dek-<name>: <colour>;` declarations. Later declarations of the same name win. */
export function parseThemeFile(text: string): ParsedTheme {
    const withoutComments = text.slice(0, MAX_THEME_FILE_BYTES).replace(/\/\*[\s\S]*?(?:\*\/|$)/g, ' ');
    const vars: Record<string, string> = {};
    const dropped: string[] = [];
    let count = 0;
    for (const match of withoutComments.matchAll(DECLARATION)) {
        const name = `--dek-${match[1]!.toLowerCase()}`;
        const value = match[2]!.replace(/\s+/g, ' ').trim();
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
