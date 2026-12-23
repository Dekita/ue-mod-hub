/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/shared/csp.ts
*
* The app's Content-Security-Policy, in one place: main sends it with the UI (base/security.ts) and
* the `yarn dev:web` server sends the same one, so a UI change the policy would block shows up in
* the browser mock too. Electron-free, Node-free.
*
*/

export const APP_SCHEME = 'app';

/** The one remote site pictures load from (mod pictures, galleries, avatars): it and its subdomains, over https. */
export const IMAGE_HOST = 'nexusmods.com';

/**
 * The policy for the packaged UI, or with `devServerUrl` for a dev server: that adds only what
 * Vite's dev client needs (inline scripts for React refresh, and its own origin and websocket).
 */
export function contentSecurityPolicy(devServerUrl: string | undefined): string {
    const dev = devServerUrl ? new URL(devServerUrl) : null;
    const devHttp = dev ? ` ${dev.origin}` : '';
    const devWs = dev ? ` ws://${dev.host}` : '';
    return [
        `default-src 'self'`,
        // Vite's dev client needs inline scripts for React refresh; production allows none.
        `script-src 'self'${dev ? ` 'unsafe-inline'${devHttp}` : ''}`,
        `style-src 'self' 'unsafe-inline'`,
        // The app's own pictures (bundled, game art over app://, a config's card as data:) and Nexus Mods.
        // The renderer applies the same rule before it sets a `src` (nexusImageUrl): this is the backstop.
        `img-src 'self' ${APP_SCHEME}: data: https://${IMAGE_HOST} https://*.${IMAGE_HOST}`,
        `font-src 'self' data:`,
        `media-src 'self'`,
        `connect-src 'self'${devHttp}${devWs}`,
        `object-src 'none'`,
        `base-uri 'none'`,
        `form-action 'none'`,
        `frame-src 'none'`,
        `frame-ancestors 'none'`,
    ].join('; ');
}
