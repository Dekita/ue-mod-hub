/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/lib/safe-url.ts
* 
* URL policy for untrusted content (mod descriptions, server text, markdown).
*  - links: http/https only
*  - images: https only
* Everything else (javascript:, data:, file:, vbscript:, blob:, relative paths, …) is refused.
* 
*/
import { APP_SCHEME, IMAGE_HOST } from '@shared/csp';

/**
 * Control characters, whitespace, zero-width and bidi-override characters are never valid inside a
 * URL we accept; browsers strip some of them ("java<TAB>script:"), so they are a classic filter bypass.
 */
function hasForbiddenChar(value: string): boolean {
    for (const ch of value) {
        const c = ch.codePointAt(0) ?? 0;
        if (
            c <= 0x20 ||
            (c >= 0x7f && c <= 0x9f) ||
            (c >= 0x200b && c <= 0x200f) ||
            c === 0x2028 ||
            c === 0x2029 ||
            (c >= 0x202a && c <= 0x202e) ||
            (c >= 0x2066 && c <= 0x2069) ||
            c === 0xfeff
        ) {
            return true;
        }
    }
    return false;
}


function normalise(raw: string): string | null {
    if (typeof raw !== 'string') return null;
    let value = raw.trim();
    if (value.length === 0 || value.length > 2048) return null;
    if (hasForbiddenChar(value)) return null;
    if (value.startsWith('//')) value = `https:${value}`;
    else if (/^www\./i.test(value)) value = `https://${value}`;
    return value;
}

function parse(raw: string, protocols: readonly string[]): string | null {
    const value = normalise(raw);
    if (!value) return null;
    // Must start with an explicit allowed scheme; never resolve relative to the app's own origin.
    if (!/^https?:\/\//i.test(value)) return null;
    let url: URL;
    try {
        url = new URL(value);
    } catch {
        return null;
    }
    if (!protocols.includes(url.protocol)) return null;
    if (!url.hostname || url.username || url.password) return null;
    return url.href;
}

/** Returns a normalised http(s) URL, or null if the value must not become a link. */
export function safeLinkUrl(raw: string): string | null {
    return parse(raw, ['http:', 'https:']);
}

/** Returns a normalised https URL, or null if the value must not be loaded as an image. */
export function safeImageUrl(raw: string): string | null {
    return parse(raw, ['https:']);
}

/** True for nexusmods.com and its subdomains (staticdelivery, images, …). */
export function isNexusHost(hostname: string): boolean {
    const host = hostname.toLowerCase();
    return host === IMAGE_HOST || host.endsWith(`.${IMAGE_HOST}`);
}

/**
 * Images in mod descriptions load only from Nexus Mods over https. Any other site could swap a
 * picture for something else later, or count who looks at it (a tracking pixel), and an app has
 * fewer protections than a browser; those images get a placeholder instead.
 */
export function nexusImageUrl(raw: string): string | null {
    const safe = safeImageUrl(raw);
    return safe && isNexusHost(new URL(safe).hostname) ? safe : null;
}

/**
 * What an `<img>` may load at all, the same list as the CSP's `img-src`: Nexus Mods over https, the
 * app's own files (game art over app://, a path on its own origin) and a `data:` picture. Null for
 * anything else. Text an author wrote never gets this far: it goes through `nexusImageUrl`.
 */
export function appImageUrl(raw: string): string | null {
    if (typeof raw !== 'string' || raw.length === 0) return null;
    if (/^data:image\/[a-z0-9.+-]+[;,]/i.test(raw)) return raw;
    const remote = nexusImageUrl(raw);
    if (remote) return remote;
    if (raw.length > 2048 || hasForbiddenChar(raw)) return null;
    const page = typeof window === 'undefined' ? null : window.location;
    try {
        const url = new URL(raw, page?.href);
        return url.protocol === `${APP_SCHEME}:` || (page !== null && url.protocol === page.protocol && url.host === page.host) ? raw : null;
    } catch {
        return null;
    }
}

/** Extracts a YouTube video id from an id or a youtube.com / youtu.be URL. */
export function youtubeId(raw: string): string | null {
    const value = raw.trim();
    if (/^[\w-]{6,20}$/.test(value)) return value;
    const url = safeLinkUrl(value);
    if (!url) return null;
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\.|^m\./, '');
    let id: string | null = null;
    if (host === 'youtu.be') id = parsed.pathname.slice(1);
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
        id = parsed.searchParams.get('v') ?? /^\/(?:embed|shorts|v)\/([\w-]+)/.exec(parsed.pathname)?.[1] ?? null;
    }
    return id && /^[\w-]{6,20}$/.test(id) ? id : null;
}
