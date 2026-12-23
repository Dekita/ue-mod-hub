/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/mods/browse-logic.ts
*
* Pure helpers for Browse: each feed's sort and time range as it comes, reading them back from
* the URL, the remembered layout, and de-duplicating paged results.
*
*/
import type { NexusBrowsePeriod, NexusBrowseSort, NexusFeed, NexusMod } from '@shared/types';

export const NEXUS_SORTS: readonly NexusBrowseSort[] = ['endorsements', 'downloads', 'new', 'updated'];
export const NEXUS_PERIODS: readonly NexusBrowsePeriod[] = ['1', '7', '14', '28', '365', 'all'];

/** Pages loaded on their own as the list's end nears, before "Load More" takes over. */
export const PAGES_BEFORE_PAUSE = 5;

/** A feed browsed through API v3 (everything but Tracked), or a search. */
export type BrowsePreset = Exclude<NexusFeed, 'tracked'> | 'search';

/** How each preset sorts and how far back it goes, as it comes. */
export const PRESETS: Record<BrowsePreset, { sort: NexusBrowseSort; period: NexusBrowsePeriod }> = {
    // Trending: the most endorsed of the mods added this week (as the Nexus site and Vortex do).
    trending: { sort: 'endorsements', period: '7' },
    latestAdded: { sort: 'new', period: 'all' },
    latestUpdated: { sort: 'updated', period: 'all' },
    search: { sort: 'endorsements', period: 'all' },
};

const isSort = (value: string | null): value is NexusBrowseSort => NEXUS_SORTS.includes(value as NexusBrowseSort);
const isPeriod = (value: string | null): value is NexusBrowsePeriod => NEXUS_PERIODS.includes(value as NexusBrowsePeriod);

/** The view's sort and time range: the URL's (`?sort=`, `?period=`) where valid, else the preset's. */
export function browseView(preset: BrowsePreset, params: URLSearchParams): { sort: NexusBrowseSort; period: NexusBrowsePeriod } {
    const sort = params.get('sort');
    const period = params.get('period');
    return { sort: isSort(sort) ? sort : PRESETS[preset].sort, period: isPeriod(period) ? period : PRESETS[preset].period };
}

/** Sets a view value in the URL, dropping it when it is the preset's own (so links stay short). */
export function withViewParam(params: URLSearchParams, preset: BrowsePreset, name: 'sort' | 'period', value: string): URLSearchParams {
    const next = new URLSearchParams(params);
    if (PRESETS[preset][name] === value) next.delete(name);
    else next.set(name, value);
    return next;
}

export type BrowseLayout = 'grid' | 'list';
export const LAYOUT_STORAGE_KEY = 'umh.browse.layout';

export function readLayout(storage: Pick<Storage, 'getItem'> | null = typeof localStorage === 'undefined' ? null : localStorage): BrowseLayout {
    try {
        return storage?.getItem(LAYOUT_STORAGE_KEY) === 'list' ? 'list' : 'grid';
    } catch {
        return 'grid';
    }
}

export function saveLayout(layout: BrowseLayout, storage: Pick<Storage, 'setItem'> | null = typeof localStorage === 'undefined' ? null : localStorage): void {
    try {
        storage?.setItem(LAYOUT_STORAGE_KEY, layout);
    } catch {
        // Storage full or blocked: the layout just isn't remembered.
    }
}

/** Each mod once, where it first came: a mod that moves between pages can be sent twice. */
export function dedupeMods(mods: readonly NexusMod[]): NexusMod[] {
    const seen = new Set<number>();
    return mods.filter((m) => (seen.has(m.modId) ? false : (seen.add(m.modId), true)));
}
