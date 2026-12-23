/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/vdf.ts
* 
* Parses Valve's text KeyValues format used by Steam library and app manifest files.
* 
* Minimal parser for Valve's text KeyValues format (libraryfolders.vdf, appmanifest_*.acf).
* Supports quoted/unquoted tokens, escapes, // comments and [$CONDITION] suffixes (ignored).
* Duplicate keys: the last one wins. Malformed input throws.
* 
*/
export interface VdfObject {
    [key: string]: string | VdfObject;
}

type Token = { kind: 'string'; value: string } | { kind: 'open' } | { kind: 'close' };

const ESCAPES: Record<string, string> = { n: '\n', t: '\t', '\\': '\\', '"': '"' };

function tokenize(text: string): Token[] {
    const tokens: Token[] = [];
    let i = 0;
    while (i < text.length) {
        const char = text[i] as string;
        if (/\s/.test(char)) {
            i++;
        } else if (char === '/' && text[i + 1] === '/') {
            while (i < text.length && text[i] !== '\n') i++;
        } else if (char === '{') {
            tokens.push({ kind: 'open' });
            i++;
        } else if (char === '}') {
            tokens.push({ kind: 'close' });
            i++;
        } else if (char === '[') {
            const end = text.indexOf(']', i);
            if (end < 0) throw new Error('VDF: unterminated condition');
            i = end + 1;
        } else if (char === '"') {
            let value = '';
            i++;
            for (;;) {
                if (i >= text.length) throw new Error('VDF: unterminated string');
                const c = text[i] as string;
                if (c === '"') break;
                if (c === '\\' && i + 1 < text.length) {
                    const next = text[i + 1] as string;
                    value += ESCAPES[next] ?? `\\${next}`;
                    i += 2;
                    continue;
                }
                value += c;
                i++;
            }
            i++;
            tokens.push({ kind: 'string', value });
        } else {
            let value = '';
            while (i < text.length && !/[\s{}"]/.test(text[i] as string)) value += text[i++];
            tokens.push({ kind: 'string', value });
        }
    }
    return tokens;
}

export function parseVdf(text: string): VdfObject {
    const tokens = tokenize(text.replace(/^\uFEFF/, ''));
    let pos = 0;

    const parseObject = (nested: boolean): VdfObject => {
        const object: VdfObject = Object.create(null) as VdfObject;
        for (;;) {
            const token = tokens[pos];
            if (!token) {
                if (nested) throw new Error('VDF: missing "}"');
                return object;
            }
            if (token.kind === 'close') {
                if (!nested) throw new Error('VDF: unexpected "}"');
                pos++;
                return object;
            }
            if (token.kind === 'open') throw new Error('VDF: unexpected "{"');
            pos++;
            const value = tokens[pos];
            if (!value) throw new Error(`VDF: missing value for "${token.value}"`);
            pos++;
            if (value.kind === 'open') object[token.value] = parseObject(true);
            else if (value.kind === 'string') object[token.value] = value.value;
            else throw new Error('VDF: unexpected "}"');
        }
    };

    return parseObject(false);
}

/** Case-insensitive child lookup (Valve files are inconsistent about key casing). */
export function vdfGet(object: VdfObject | undefined, key: string): string | VdfObject | undefined {
    if (!object) return undefined;
    const wanted = key.toLowerCase();
    for (const [name, value] of Object.entries(object)) if (name.toLowerCase() === wanted) return value;
    return undefined;
}

export function vdfObject(value: string | VdfObject | undefined): VdfObject | undefined {
    return value !== undefined && typeof value === 'object' ? value : undefined;
}

export function vdfString(value: string | VdfObject | undefined): string | undefined {
    return typeof value === 'string' ? value : undefined;
}
