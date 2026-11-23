/** Route resolution for the Mods area (pure; see ModsPage). */

export const MODS_TABS = ['installed', 'browse', 'lists', 'cache'] as const;
export type ModsTab = (typeof MODS_TABS)[number];
export const isModsTab = (value: string): value is ModsTab => (MODS_TABS as readonly string[]).includes(value);

/** What is known about the game's installed mods: still loading, failed, or the count. */
export type InstalledInfo = { status: 'pending' } | { status: 'error' } | { status: 'success'; count: number };

export type ModsRoute = { kind: 'tab'; tab: ModsTab } | { kind: 'pending' } | { kind: 'deepLink'; modId: number };

/**
 * Which view a `/mods/<splat>` URL shows.
 *   ''              → Installed, or Browse (Trending) when nothing is installed and the game is on Nexus.
 *                     While the installed list is still loading the answer is 'pending' (render a
 *                     placeholder, never a redirect: the index route renders the view in place).
 *   '<tab>'         → that tab
 *   'nexus/<id>'    → deep link to a mod's details
 *   anything else   → Installed
 */
export function resolveModsRoute(splat: string, installed: InstalledInfo, hasNexus: boolean): ModsRoute {
    const clean = splat.replace(/\/+$/, '');
    const deepLink = /^nexus\/(\d{1,9})$/.exec(clean);
    if (deepLink) return { kind: 'deepLink', modId: Number(deepLink[1]) };
    if (isModsTab(clean)) return { kind: 'tab', tab: clean };
    if (clean !== '') return { kind: 'tab', tab: 'installed' };
    if (!hasNexus) return { kind: 'tab', tab: 'installed' };
    if (installed.status === 'pending') return { kind: 'pending' };
    if (installed.status === 'error') return { kind: 'tab', tab: 'installed' };
    return { kind: 'tab', tab: installed.count > 0 ? 'installed' : 'browse' };
}
