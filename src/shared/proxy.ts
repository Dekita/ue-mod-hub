/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/shared/proxy.ts
*
* The proxy setting: use the system's proxy (the default), none, or one the user types in as
* http://host:port, https://host:port, socks4://host:port or socks5://host:port.
*
*/

export const PROXY_MODES = ['system', 'none', 'custom'] as const;
export type ProxyMode = (typeof PROXY_MODES)[number];

const PROXY_SCHEMES = new Set(['http:', 'https:', 'socks4:', 'socks5:']);

/**
 * The proxy address in the form Chromium's proxy rules take (scheme://host:port), or null when it
 * is not one: another scheme, no port, a path, or a user name and password (not supported).
 */
export function normaliseProxyUrl(input: string): string | null {
    let url: URL;
    try {
        url = new URL(input.trim());
    } catch {
        return null;
    }
    if (!PROXY_SCHEMES.has(url.protocol) || !url.hostname || !url.port) return null;
    if (url.username || url.password || (url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) return null;
    return `${url.protocol}//${url.host}`;
}
