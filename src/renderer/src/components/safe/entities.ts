/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/safe/entities.ts
* 
* Decodes HTML entities in untrusted text into plain text and strips bidi control characters.
* Shared by the BBCode parser, PlainText and the Nexus changelog helper.
* 
*/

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

/** Bidi overrides/isolates can make text read differently from what it is ("exe.txt" tricks). */
export function stripBidiControls(text: string): string {
    let out = '';
    for (const ch of text) {
        const c = ch.codePointAt(0) ?? 0;
        if ((c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069) || c === 0x200e || c === 0x200f) continue;
        out += ch;
    }
    return out;
}

const UNSAFE_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/**
 * For text an author wrote that is shown as running text (a mod description): bidi controls and
 * the control characters that have no business in text (C0 other than tab and line breaks, DEL, C1).
 */
export function stripUnsafeChars(text: string): string {
    return text.replace(UNSAFE_CHARS, '');
}

/**
 * Decodes HTML entities into plain text. Never produces markup: the result is rendered as text.
 * Bidi and control characters written as entities are dropped, so `&#x202E;` cannot reorder what follows.
 */
export function decodeEntities(text: string): string {
    if (!text.includes('&')) return text;
    return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (match, body: string) => {
        if (body[0] === '#') {
            const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
            // Drop NUL, surrogates and out-of-range code points.
            if (!Number.isFinite(code) || code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return '';
            return stripUnsafeChars(String.fromCodePoint(code));
        }
        return NAMED_ENTITIES[body.toLowerCase()] ?? match;
    });
}
