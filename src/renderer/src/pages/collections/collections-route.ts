/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/collections/collections-route.ts
*
* Pure helpers of the Collections page: which tab a URL shows, and the browse tab's sort order as
* it is read from and written to the URL.
*
*/
import type { NexusCollectionSort } from '@shared/types';

export type CollectionsTab = 'yours' | 'browse';

export const COLLECTION_TAB_PATHS: Record<CollectionsTab, string> = { yours: '/collections', browse: '/collections/browse' };

/** Which tab a `/collections/<splat>` URL shows: `browse` is the Nexus Mods list, anything else the user's own collections. */
export function resolveCollectionsTab(splat: string): CollectionsTab {
    return splat.replace(/\/+$/, '') === 'browse' ? 'browse' : 'yours';
}

export const COLLECTION_SORTS: readonly NexusCollectionSort[] = ['endorsements', 'downloads', 'updated'];
export const DEFAULT_COLLECTION_SORT: NexusCollectionSort = 'endorsements';

/** The list's order: the URL's `?sort=` where valid, else most endorsed. */
export function collectionSort(params: URLSearchParams): NexusCollectionSort {
    const value = params.get('sort');
    return COLLECTION_SORTS.includes(value as NexusCollectionSort) ? (value as NexusCollectionSort) : DEFAULT_COLLECTION_SORT;
}

/** Sets the order in the URL, dropping it when it is the usual one (so links stay short). */
export function withCollectionSort(params: URLSearchParams, sort: NexusCollectionSort): URLSearchParams {
    const next = new URLSearchParams(params);
    if (sort === DEFAULT_COLLECTION_SORT) next.delete('sort');
    else next.set('sort', sort);
    return next;
}
