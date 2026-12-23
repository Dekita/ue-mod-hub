/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/mods/mods-route.ts
* 
* Pure route resolution for the Mods area, choosing the tab to show from the URL and loaded state
* (see ModsPage).
* 
*/

const MODS_TABS = ['installed', 'browse', 'cache'] as const;
export type ModsTab = (typeof MODS_TABS)[number];
const isModsTab = (value: string): value is ModsTab => (MODS_TABS as readonly string[]).includes(value);

/** What is known about the game's installed mods: still loading, failed, or the count. */
export type InstalledInfo = { status: 'pending' } | { status: 'error' } | { status: 'success'; count: number };

export type ModsRoute = { kind: 'tab'; tab: ModsTab } | { kind: 'pending' };

/**
 * Which view a `/mods/<splat>` URL shows.
 *   ''              → Installed, or Browse (Trending) when nothing is installed and the game is on Nexus.
 *                     While the installed list is still loading the answer is 'pending' (render a
 *                     placeholder, never a redirect: the index route renders the view in place).
 *   '<tab>'         → that tab
 *   anything else   → Installed
 * (`nexus/<id>` deep links never get here: ModsPage redirects them to Browse first.)
 */
export function resolveModsRoute(splat: string, installed: InstalledInfo, hasNexus: boolean): ModsRoute {
    const clean = splat.replace(/\/+$/, '');
    if (isModsTab(clean)) return { kind: 'tab', tab: clean };
    if (clean !== '') return { kind: 'tab', tab: 'installed' };
    if (!hasNexus) return { kind: 'tab', tab: 'installed' };
    if (installed.status === 'pending') return { kind: 'pending' };
    if (installed.status === 'error') return { kind: 'tab', tab: 'installed' };
    return { kind: 'tab', tab: installed.count > 0 ? 'installed' : 'browse' };
}
