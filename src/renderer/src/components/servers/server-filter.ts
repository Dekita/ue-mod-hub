/** Pure search / filter / sort for the server browser. */
import type { ServerEntry } from '@shared/types';

export type ServerSort = 'players' | 'name' | 'mods';

export interface ServerFilter {
    query: string;
    sort: ServerSort;
    hideFull: boolean;
    hideLocked: boolean;
    /** Only servers that need no mods. */
    hideModded: boolean;
}

export const DEFAULT_SERVER_FILTER: ServerFilter = { query: '', sort: 'players', hideFull: false, hideLocked: false, hideModded: false };

/** Lower-cases and drops invisible/bidi characters so "Pal‮PVE" still matches "pal". */
export function normaliseText(text: string): string {
    let out = '';
    for (const ch of text.normalize('NFKC')) {
        const c = ch.codePointAt(0) ?? 0;
        if ((c >= 0x200b && c <= 0x200f) || (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069) || c === 0xfeff) continue;
        out += ch;
    }
    return out.toLowerCase();
}

export function isFull(server: Pick<ServerEntry, 'players' | 'maxPlayers'>): boolean {
    return server.players !== null && server.maxPlayers !== null && server.maxPlayers > 0 && server.players >= server.maxPlayers;
}

function matches(server: ServerEntry, terms: string[]): boolean {
    if (!terms.length) return true;
    const haystack = normaliseText(`${server.name}\n${server.description}\n${server.gameVersion ?? ''}\n${server.platform ?? ''}`);
    return terms.every((term) => haystack.includes(term));
}

const byName = (a: ServerEntry, b: ServerEntry) => normaliseText(a.name).localeCompare(normaliseText(b.name));

const COMPARATORS: Record<ServerSort, (a: ServerEntry, b: ServerEntry) => number> = {
    // Unknown player counts sort last; ties by name so the order is stable between refreshes.
    players: (a, b) => (b.players ?? -1) - (a.players ?? -1) || byName(a, b),
    name: byName,
    mods: (a, b) => b.requiredModCount + b.optionalModCount - (a.requiredModCount + a.optionalModCount) || byName(a, b),
};

export function filterServers(servers: readonly ServerEntry[], filter: ServerFilter): ServerEntry[] {
    const terms = normaliseText(filter.query).split(/\s+/).filter(Boolean);
    return servers
        .filter((s) => matches(s, terms))
        .filter((s) => !(filter.hideFull && isFull(s)))
        .filter((s) => !(filter.hideLocked && s.hasPassword))
        .filter((s) => !(filter.hideModded && s.requiredModCount > 0))
        .sort(COMPARATORS[filter.sort]);
}

/** How many of the toggle filters are on (for the filter button badge). */
export function activeFilterCount(filter: ServerFilter): number {
    return Number(filter.hideFull) + Number(filter.hideLocked) + Number(filter.hideModded);
}
