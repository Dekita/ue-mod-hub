/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/collections/BrowseCollections.tsx
*
* The Collections page's second tab: the collections shared for the active game on Nexus Mods (the
* public API, no key needed), sorted and searched, as the same cards the Mods page browses with.
* A card opens the collection's details, which lead into its preview.
*
*/
import { useCallback, useMemo, useState } from 'react';
import { keepPreviousData, useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import type { ManagedGame, NexusCollection, NexusCollectionSort } from '@shared/types';
import { BlockButton, EmptyState, Panel, Select, Spinner } from '@/components/ui';
import { ModCard, ModCardGrid, ModCardSkeletons } from '@/components/mods/ModCard';
import { NexusCollectionDialog } from '@/components/mods/NexusCollection';
import { mainScrollRoot } from '@/components/shell/main-scroll';
import { invokeCommand, queryKeys } from '@/data';
import { cn } from '@/lib/cn';
import { formatCompact, formatNumber } from '@/lib/format';
import { useInView } from '@/lib/useInView';
import { useI18n } from '@/i18n';
import { NexusErrorState } from '@/pages/mods/BrowseStates';
import { PAGES_BEFORE_PAUSE } from '@/pages/mods/browse-logic';
import { COLLECTION_SORTS } from './collections-route';

export interface BrowseCollectionsProps {
    game: ManagedGame;
    /** Search words; empty for the plain list. */
    query: string;
    sort: NexusCollectionSort;
    onSortChange: (sort: NexusCollectionSort) => void;
}

/** Each collection once, where it first came: one that moves between pages can be sent twice. */
function dedupe(collections: readonly NexusCollection[]): NexusCollection[] {
    const seen = new Set<string>();
    return collections.filter((c) => (seen.has(c.slug) ? false : (seen.add(c.slug), true)));
}

/**
 * Pages of 20, loaded as the end nears for five pages, then by "Load More" (as the mods are).
 * Changing the order keeps the last results on screen until the new ones arrive.
 */
export function BrowseCollections({ game, query, sort, onSortChange }: BrowseCollectionsProps) {
    const { t, locale } = useI18n();
    const queryClient = useQueryClient();
    const args = { gameId: game.id, sort, ...(query ? { query } : {}) };
    const search = useInfiniteQuery({
        queryKey: [...queryKeys.command('nexus.collections', args), 'pages'],
        queryFn: ({ pageParam }) => invokeCommand('nexus.collections', { ...args, ...(pageParam ? { offset: pageParam } : {}) }),
        initialPageParam: 0,
        getNextPageParam: (last) => last.nextOffset ?? undefined,
        placeholderData: keepPreviousData,
        staleTime: 5 * 60_000,
        retry: false,
    });
    const collections = useMemo(() => dedupe(search.data?.pages.flatMap((p) => p.collections) ?? []), [search.data]);
    const total = search.data?.pages[0]?.total ?? 0;
    const pages = search.data?.pages.length ?? 0;
    const { hasNextPage, isFetchingNextPage, fetchNextPage } = search;
    const [opened, setOpened] = useState<NexusCollection | null>(null);

    // Auto-loading pauses every few pages; "Load More" carries on for as many again.
    const [autoUntil, setAutoUntil] = useState(PAGES_BEFORE_PAUSE);
    const paused = hasNextPage && pages >= autoUntil;
    const loadMore = useCallback(() => {
        if (!isFetchingNextPage) void fetchNextPage();
    }, [isFetchingNextPage, fetchNextPage]);
    const sentinelRef = useInView(loadMore, { enabled: hasNextPage && !paused && !search.isFetchNextPageError, root: mainScrollRoot, rootMargin: '600px 0px' });
    const resume = () => {
        setAutoUntil(pages + PAGES_BEFORE_PAUSE);
        loadMore();
    };
    const showing = t('collections.browse.showing', { loaded: formatNumber(collections.length, locale), total: formatNumber(total, locale) });

    const toolbar = (
        <div className="flex flex-wrap items-center gap-3">
            <p className="min-w-0 flex-1 text-sm text-muted" aria-live="polite">
                {search.isLoading ? ' ' : query ? t('collections.browse.results', { count: total, query }) : showing}
            </p>
            <Select<NexusCollectionSort>
                size="sm"
                className="w-auto min-w-[180px]"
                aria-label={t('collections.browse.sortLabel')}
                value={sort}
                onValueChange={onSortChange}
                options={COLLECTION_SORTS.map((value) => ({ value, label: t(`collections.browse.sorts.${value}`) }))}
            />
        </div>
    );

    let results;
    if (search.isLoading) {
        results = <ModCardSkeletons />;
    } else if (search.isError && collections.length === 0) {
        results = <NexusErrorState error={search.error} onRetry={() => void search.refetch()} retrying={search.isFetching} />;
    } else if (collections.length === 0) {
        results = (
            <Panel>
                {query ? (
                    <EmptyState title={t('collections.browse.noResults')} description={t('collections.browse.noResultsHint')} />
                ) : (
                    <EmptyState title={t('collections.browse.empty', { game: game.name })} description={t('collections.browse.emptyHint')} />
                )}
            </Panel>
        );
    } else {
        results = (
            <>
                <ModCardGrid aria-label={t('collections.browse.listLabel')} aria-busy={search.isPlaceholderData || undefined} className={cn('transition-opacity duration-150', search.isPlaceholderData && 'opacity-60')}>
                    {collections.map((collection) => (
                        <ModCard
                            key={collection.slug}
                            // Like a mod's card: an adult collection keeps its picture and gets the flag below.
                            pictureUrl={collection.thumbnailUrl ?? collection.tileUrl}
                            name={collection.name}
                            by={[collection.author, collection.modCount ? t('collections.browse.cardMods', { count: collection.modCount }) : null].filter(Boolean).join('  ·  ')}
                            summary={collection.summary}
                            meta={t('collections.browse.cardMeta', { downloads: formatCompact(collection.downloads, locale), endorsements: formatCompact(collection.endorsements, locale) })}
                            flag={collection.adult ? { tone: 'off', label: t('collections.details.adult') } : null}
                            onOpen={() => setOpened(collection)}
                        />
                    ))}
                </ModCardGrid>
                {hasNextPage ? (
                    <div ref={paused ? undefined : sentinelRef} className="flex flex-col items-center gap-2 py-4">
                        {paused || search.isFetchNextPageError ? (
                            <>
                                {paused ? <p className="text-sm text-muted">{t('collections.browse.paused', { count: formatNumber(collections.length, locale) })}</p> : null}
                                <BlockButton size="sm" tooltip={t('tips.mods.moreCollections')} title={search.isFetchNextPageError ? t('common.retry') : t('mods.browse.loadMore')} onClick={resume} loading={isFetchingNextPage} />
                            </>
                        ) : (
                            <Spinner className="text-muted" />
                        )}
                    </div>
                ) : null}
            </>
        );
    }

    return (
        <div className="flex flex-col gap-3.5">
            {toolbar}
            {results}
            {collections.length > 0 && !hasNextPage && !search.isLoading ? <p className="text-center text-sm text-muted">{showing}</p> : null}
            <NexusCollectionDialog game={game} collection={opened} onClose={() => setOpened(null)} onApplied={() => void queryClient.invalidateQueries({ queryKey: queryKeys.all('mods.collections') })} />
        </div>
    );
}
