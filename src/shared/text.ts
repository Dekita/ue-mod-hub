/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/shared/text.ts
* 
* Small text helpers that clean version labels and decode HTML entities for display.
* 
*/
/** Version label without a leading "v" (the UI adds its own), e.g. "v1.2" → "1.2". */
export function cleanVersion(raw: string | null | undefined): string {
    return (raw ?? '').trim().replace(/^v+(?=\d)/i, '');
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Decodes the handful of HTML entities Nexus leaves in plain-text fields. The result is still only ever rendered as text. */
export function decodeEntities(text: string): string {
    return text.replace(/&(#x?[0-9a-f]{1,6}|[a-z]{2,6});/gi, (match, body: string) => {
        if (body[0] === '#') {
            const code = body[1]?.toLowerCase() === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
            return Number.isFinite(code) && code > 31 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
        }
        return ENTITIES[body.toLowerCase()] ?? match;
    });
}

/** Nexus summaries are plain text but often carry `<br />` tags and entities; make them readable text. */
export function cleanSummary(raw: string | null | undefined): string {
    return decodeEntities((raw ?? '').replace(/<br\s*\/?>/gi, ' '))
        .replace(/\s{2,}/g, ' ')
        .trim();
}
