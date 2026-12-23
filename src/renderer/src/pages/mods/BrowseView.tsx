/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/mods/BrowseView.tsx
*
* Renders the Nexus Mods browse tab: Latest / Trending / Updated and search (API v3, no key
* needed) with sort and time range, as a card grid or full-width rows; and Tracked (needs the key).
* Either opens the details dialog, which steps through the same list.
*
*/
import { useCallback, useEffect, useMemo, useState } from 'react';
import { keepPreviousData, useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import type { NexusBrowsePeriod, NexusBrowseSort, NexusMod } from '@shared/types';
import { BlockButton, EmptyState, Panel, SegTabs, Select, Spinner, toast } from '@/components/ui';
import type { InstallContext } from '@/components/mods/install-context';
import { ModCardSkeletons } from '@/components/mods/ModCard';
import { useProgressive } from '@/components/mods/useProgressive';
import { invokeCommand, queryKeys, useCommandQuery } from '@/data';
import { isApiError } from '@/lib/api';
import { formatNumber } from '@/lib/format';
import { useI18n } from '@/i18n';
import { useInView } from '@/lib/useInView';
import { mainScrollRoot } from '@/components/shell/main-scroll';
import type { BrowseLayout } from './browse-logic';
import { NEXUS_PERIODS, NEXUS_SORTS, PAGES_BEFORE_PAUSE, dedupeMods } from './browse-logic';
import { ModGrid, ModList } from './BrowseMods';
import type { OpenMod } from './BrowseMods';
import { ConnectNexus, NexusErrorState, NoNexus } from './BrowseStates';

export type { OpenMod } from './BrowseMods';

const PAGE = 40;

/** `onOpen` with the list filled in. */
function useOpenFromList(onOpen: OpenMod, list: readonly NexusMod[]): OpenMod {
    return useCallback((modId, from) => onOpen(modId, from, list), [onOpen, list]);
}

// ───────────────────────────── tracked ─────────────────────────────

export interface BrowseTrackedProps {
    ctx: InstallContext;
    onOpen: OpenMod;
    onInstallFile: () => void;
}

/** The user's tracked mods (REST v1: needs the key). */
export function BrowseTracked({ ctx, onOpen, onInstallFile }: BrowseTrackedProps) {
    const { t } = useI18n();
    const enabled = Boolean(ctx.game.nexusSlug) && ctx.hasKey;
    const result = useCommandQuery('nexus.tracked', { gameId: ctx.game.id }, { enabled });
    const mods = useMemo(() => dedupeMods(result.data ?? []), [result.data]);
    const { limit, sentinelRef } = useProgressive(mods.length, PAGE, 'tracked');
    const open = useOpenFromList(onOpen, mods);
    if (!ctx.game.nexusSlug) return <NoNexus ctx={ctx} onInstallFile={onInstallFile} />;
    if (!ctx.hasKey) return <ConnectNexus description={t('mods.browse.noKeyHint')} />;
    if (result.isLoading) return <ModCardSkeletons />;
    if (result.isError) return <NexusErrorState error={result.error} onRetry={() => void result.refetch()} retrying={result.isFetching} />;
    if (mods.length === 0) {
        return (
            <Panel>
                <EmptyState title={t('mods.browse.emptyTracked')} description={t('mods.browse.emptyTrackedHint')} />
            </Panel>
        );
    }
    return (
        <>
            <ModGrid ctx={ctx} mods={mods.slice(0, limit)} onOpen={open} />
            {limit < mods.length ? (
                <div ref={sentinelRef} className="flex justify-center py-4">
                    <Spinner className="text-muted" />
                </div>
            ) : null}
        </>
    );
}

// ───────────────────────────── browse (v3) ─────────────────────────────

export interface BrowseListProps {
    ctx: InstallContext;
    /** Name search; empty for the plain list. */
    query: string;
    sort: NexusBrowseSort;
    period: NexusBrowsePeriod;
    layout: BrowseLayout;
    onSortChange: (sort: NexusBrowseSort) => void;
    onPeriodChange: (period: NexusBrowsePeriod) => void;
    onLayoutChange: (layout: BrowseLayout) => void;
    onOpen: OpenMod;
    onInstallFile: () => void;
}

/**
 * Latest / Trending / Updated and search results: pages of 20 by cursor, loaded as the end nears
 * for five pages, then by "Load More" (so the list does not run away). Changing the sort or time
 * range keeps the last results on screen until the new ones arrive.
 */
export function BrowseList(props: BrowseListProps) {
    if (!props.ctx.game.nexusSlug) return <NoNexus ctx={props.ctx} onInstallFile={props.onInstallFile} />;
    return <BrowseResults {...props} />;
}

function BrowseResults({ ctx, query, sort, period, layout, onSortChange, onPeriodChange, onLayoutChange, onOpen }: BrowseListProps) {
    const { t, locale } = useI18n();
    const queryClient = useQueryClient();
    const gameId = ctx.game.id;
    const args = { gameId, sort, period, ...(query ? { query } : {}) };
    const queryKey = [...queryKeys.command('nexus.browse', args), 'pages'];
    const search = useInfiniteQuery({
        queryKey,
        queryFn: ({ pageParam }) => invokeCommand('nexus.browse', { ...args, ...(pageParam ? { cursor: pageParam } : {}) }),
        initialPageParam: '',
        getNextPageParam: (last) => last.nextCursor ?? undefined,
        placeholderData: keepPreviousData,
        staleTime: 5 * 60_000,
        retry: false,
    });
    const mods = useMemo(() => dedupeMods(search.data?.pages.flatMap((p) => p.mods) ?? []), [search.data]);
    const total = search.data?.pages[0]?.total ?? 0;
    const pages = search.data?.pages.length ?? 0;
    const { hasNextPage, isFetchingNextPage, fetchNextPage } = search;
    const open = useOpenFromList(onOpen, mods);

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

    // A refused cursor (the list changed on Nexus) starts the list again from the first page.
    const expired = search.isFetchNextPageError && isApiError(search.error) && search.error.code === 'NEXUS_CURSOR_EXPIRED';
    const keyText = JSON.stringify(queryKey);
    useEffect(() => {
        if (!expired) return;
        toast.info(t('mods.browse.cursorExpired'));
        setAutoUntil(PAGES_BEFORE_PAUSE);
        void queryClient.resetQueries({ queryKey: JSON.parse(keyText) as unknown[], exact: true });
    }, [expired, keyText, queryClient, t]);

    const toolbar = (
        <div className="flex flex-wrap items-center gap-3">
            <p className="min-w-0 flex-1 text-sm text-muted" aria-live="polite">
                {search.isLoading ? ' ' : query ? t('mods.browse.results', { count: total, query }) : t('mods.browse.showing', { loaded: formatNumber(mods.length, locale), total: formatNumber(total, locale) })}
            </p>
            <Select<NexusBrowseSort>
                size="sm"
                className="w-auto min-w-[180px]"
                aria-label={t('mods.browse.sortLabel')}
                value={sort}
                onValueChange={onSortChange}
                options={NEXUS_SORTS.map((value) => ({ value, label: t(`mods.browse.sorts.${value}`) }))}
            />
            <Select<NexusBrowsePeriod>
                size="sm"
                className="w-auto min-w-[150px]"
                aria-label={t('mods.browse.periodLabel')}
                value={period}
                onValueChange={onPeriodChange}
                options={NEXUS_PERIODS.map((value) => ({ value, label: t(`mods.browse.periods.${value}`) }))}
            />
            <SegTabs<BrowseLayout>
                size="sm"
                aria-label={t('mods.browse.layoutLabel')}
                value={layout}
                onValueChange={onLayoutChange}
                items={[
                    { value: 'grid', label: t('mods.browse.layouts.grid') },
                    { value: 'list', label: t('mods.browse.layouts.list') },
                ]}
            />
        </div>
    );

    let results;
    if (search.isLoading) {
        results = <ModCardSkeletons />;
    } else if (search.isError && mods.length === 0) {
        results = <NexusErrorState error={search.error} onRetry={() => void search.refetch()} retrying={search.isFetching} />;
    } else if (mods.length === 0) {
        results = (
            <Panel>
                {query ? <EmptyState title={t('mods.browse.noResults')} description={t('mods.browse.noResultsHint')} /> : <EmptyState title={t('mods.browse.emptyFeed')} />}
            </Panel>
        );
    } else {
        const more = hasNextPage ? (
            <div ref={paused ? undefined : sentinelRef} className="flex flex-col items-center gap-2 py-4">
                {paused || search.isFetchNextPageError ? (
                    <>
                        {paused ? <p className="text-sm text-muted">{t('mods.browse.paused', { count: formatNumber(mods.length, locale) })}</p> : null}
                        <BlockButton size="sm" tooltip={t('tips.mods.loadMore')} title={search.isFetchNextPageError ? t('common.retry') : t('mods.browse.loadMore')} onClick={resume} loading={isFetchingNextPage} />
                    </>
                ) : (
                    <Spinner className="text-muted" />
                )}
            </div>
        ) : null;
        results = (
            <>
                {layout === 'list' ? <ModList ctx={ctx} mods={mods} onOpen={open} dimmed={search.isPlaceholderData} /> : <ModGrid ctx={ctx} mods={mods} onOpen={open} dimmed={search.isPlaceholderData} />}
                {more}
            </>
        );
    }

    return (
        <div className="flex flex-col gap-3.5">
            {toolbar}
            {results}
            {mods.length > 0 && !hasNextPage && !search.isLoading ? <p className="text-center text-sm text-muted">{t('mods.browse.showing', { loaded: formatNumber(mods.length, locale), total: formatNumber(total, locale) })}</p> : null}
        </div>
    );
}
