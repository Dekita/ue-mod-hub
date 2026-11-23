import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import type { NexusFeed, NexusMod } from '@shared/types';
import { BlockButton, EmptyState, ErrorState, Panel, Spinner } from '@/components/ui';
import { BlockNav } from '@/components/mods/BlockNav';
import { useAdultReveal } from '@/components/mods/install-context';
import type { InstallContext } from '@/components/mods/install-context';
import { isJobActive, useTrackedJob } from '@/components/mods/install-tracker';
import { ModCard, ModCardGrid, ModCardSkeletons } from '@/components/mods/ModCard';
import type { ModFlag } from '@/components/mods/ModCard';
import { useProgressive } from '@/components/mods/useProgressive';
import { invokeCommand, queryKeys, useCommandQuery } from '@/data';
import { isApiError } from '@/lib/api';
import { formatCompact, formatPercent } from '@/lib/format';
import { useI18n } from '@/i18n';
import { matchUpdates } from './installed-logic';

const PAGE = 40;

export function useDebounced<T>(value: T, ms: number): T {
    const [debounced, setDebounced] = useState(value);
    useEffect(() => {
        const timer = window.setTimeout(() => setDebounced(value), ms);
        return () => window.clearTimeout(timer);
    }, [value, ms]);
    return debounced;
}

// ───────────────────────────── states ─────────────────────────────

/** "Connect Nexus Mods / Takes 30 seconds!" — the one way out of a missing or rejected key. */
function ConnectNexus({ description }: { description: string }) {
    const { t } = useI18n();
    return (
        <Panel>
            <EmptyState
                title={t('mods.browse.noKey')}
                description={description}
                action={<BlockNav to="/settings/nexus" variant="primary" size="sm" className="min-w-[220px]" title={t('mods.browse.connect')} subtitle={t('mods.browse.connectSub')} />}
            />
        </Panel>
    );
}

function NexusErrorState({ error, onRetry, retrying }: { error: unknown; onRetry: () => void; retrying: boolean }) {
    const { t } = useI18n();
    if (isApiError(error) && (error.code === 'NEXUS_NO_KEY' || error.code === 'NEXUS_KEY_INVALID')) return <ConnectNexus description={error.message} />;
    if (isApiError(error) && error.code === 'NEXUS_RATE_LIMITED') {
        return (
            <Panel>
                <EmptyState
                    title={t('mods.browse.rateLimited')}
                    description={t('mods.browse.rateLimitedHint')}
                    action={<BlockButton size="sm" title={t('common.retry')} subtitle={t('mods.browse.retrySub')} onClick={onRetry} loading={retrying} />}
                />
            </Panel>
        );
    }
    return (
        <Panel>
            <ErrorState error={error} onRetry={onRetry} retrying={retrying} />
        </Panel>
    );
}

// ───────────────────────────── feeds ─────────────────────────────

export interface BrowseFeedProps {
    ctx: InstallContext;
    feed: NexusFeed;
    onOpen: (modId: number) => void;
    onInstallFile: () => void;
}

/** Latest / Trending / Updated / Tracked from Nexus Mods. */
export function BrowseFeed({ ctx, feed, onOpen, onInstallFile }: BrowseFeedProps) {
    const { t } = useI18n();
    if (!ctx.game.nexusSlug) {
        return (
            <Panel>
                <EmptyState
                    title={t('mods.browse.noNexus', { game: ctx.game.name })}
                    description={t('mods.browse.noNexusHint')}
                    action={<BlockButton variant="primary" size="sm" title={t('mods.page.addFromZip')} subtitle={t('mods.page.addFromZipSub')} onClick={onInstallFile} />}
                />
            </Panel>
        );
    }
    if (!ctx.hasKey) return <ConnectNexus description={t('mods.browse.noKeyHint')} />;
    return <FeedResults ctx={ctx} feed={feed} onOpen={onOpen} />;
}

function FeedResults({ ctx, feed, onOpen }: { ctx: InstallContext; feed: NexusFeed; onOpen: (modId: number) => void }) {
    const { t } = useI18n();
    const result = useCommandQuery('nexus.feed', { gameId: ctx.game.id, feed });
    const mods = useMemo(() => dedupe(result.data ?? []), [result.data]);
    const { limit, sentinelRef } = useProgressive(mods.length, PAGE, feed);
    if (result.isLoading) return <ModCardSkeletons />;
    if (result.isError) return <NexusErrorState error={result.error} onRetry={() => void result.refetch()} retrying={result.isFetching} />;
    if (mods.length === 0) {
        return (
            <Panel>
                {feed === 'tracked' ? <EmptyState title={t('mods.browse.emptyTracked')} description={t('mods.browse.emptyTrackedHint')} /> : <EmptyState title={t('mods.browse.emptyFeed')} />}
            </Panel>
        );
    }
    return (
        <>
            <ModGrid ctx={ctx} mods={mods.slice(0, limit)} onOpen={onOpen} />
            {limit < mods.length ? (
                <div ref={sentinelRef} className="flex justify-center py-4">
                    <Spinner className="text-muted" />
                </div>
            ) : null}
        </>
    );
}

// ───────────────────────────── search ─────────────────────────────

/** Nexus search results; they replace the grid while a query is active. */
export function BrowseSearch({ ctx, query, onOpen }: { ctx: InstallContext; query: string; onOpen: (modId: number) => void }) {
    const { t } = useI18n();
    const gameId = ctx.game.id;
    const search = useInfiniteQuery({
        queryKey: [...queryKeys.command('nexus.search', { gameId, query }), 'pages'],
        queryFn: ({ pageParam }) => invokeCommand('nexus.search', { gameId, query, offset: pageParam > 0 ? pageParam : undefined }),
        initialPageParam: 0,
        getNextPageParam: (last, pages) => {
            const loaded = pages.reduce((sum, p) => sum + p.mods.length, 0);
            return last.mods.length > 0 && loaded < last.total ? loaded : undefined;
        },
        staleTime: 2 * 60_000,
        retry: false,
    });
    const mods = useMemo(() => dedupe(search.data?.pages.flatMap((p) => p.mods) ?? []), [search.data]);
    const total = search.data?.pages[0]?.total ?? 0;
    const { hasNextPage, isFetchingNextPage, fetchNextPage } = search;
    const sentinelRef = useCallback(
        (node: HTMLElement | null) => {
            if (!node || !hasNextPage || typeof IntersectionObserver === 'undefined') return;
            const observer = new IntersectionObserver(
                (entries) => {
                    if (entries.some((e) => e.isIntersecting) && !isFetchingNextPage) void fetchNextPage();
                },
                { root: document.getElementById('main-scroll'), rootMargin: '600px 0px' },
            );
            observer.observe(node);
            return () => observer.disconnect();
        },
        [hasNextPage, isFetchingNextPage, fetchNextPage],
    );

    if (search.isLoading) return <ModCardSkeletons />;
    if (search.isError && mods.length === 0) return <NexusErrorState error={search.error} onRetry={() => void search.refetch()} retrying={search.isFetching} />;
    if (mods.length === 0) {
        return (
            <Panel>
                <EmptyState title={t('mods.browse.noResults')} description={t('mods.browse.noResultsHint')} />
            </Panel>
        );
    }
    return (
        <div className="flex flex-col gap-3.5">
            <p className="text-sm text-muted" aria-live="polite">
                {t('mods.browse.results', { count: total, query })}
            </p>
            <ModGrid ctx={ctx} mods={mods} onOpen={onOpen} />
            {hasNextPage ? (
                <div ref={sentinelRef} className="flex justify-center py-4">
                    <BlockButton size="sm" title={t('mods.browse.loadMore')} onClick={() => void fetchNextPage()} loading={isFetchingNextPage} />
                </div>
            ) : null}
        </div>
    );
}

function dedupe(mods: NexusMod[]): NexusMod[] {
    const seen = new Set<number>();
    return mods.filter((m) => (seen.has(m.modId) ? false : (seen.add(m.modId), true)));
}

// ───────────────────────────── grid ─────────────────────────────

function ModGrid({ ctx, mods, onOpen }: { ctx: InstallContext; mods: NexusMod[]; onOpen: (modId: number) => void }) {
    const revealed = useAdultReveal((s) => s.revealed);
    const reveal = useAdultReveal((s) => s.reveal);
    // Uses an update check the user already ran (never starts one from here).
    const checked = useCommandQuery('mods.checkUpdates', { gameId: ctx.game.id }, { enabled: false }).data;
    const updates = useMemo(() => matchUpdates([...ctx.installed.values()], checked), [ctx.installed, checked]);
    return (
        <ModCardGrid>
            {mods.map((mod) => {
                const installed = ctx.installed.get(mod.modId);
                const update = installed?.key ? updates.get(installed.key) : undefined;
                return (
                    <BrowseCard
                        key={mod.modId}
                        gameId={ctx.game.id}
                        mod={mod}
                        installedVersion={installed ? installed.version : null}
                        installedEnabled={installed?.enabled ?? true}
                        updateVersion={update?.latestVersion ?? null}
                        revealed={revealed.has(mod.modId)}
                        onOpen={onOpen}
                        onReveal={reveal}
                    />
                );
            })}
        </ModCardGrid>
    );
}

interface BrowseCardProps {
    gameId: string;
    mod: NexusMod;
    /** Installed version, or null when the mod is not installed. */
    installedVersion: string | null;
    installedEnabled: boolean;
    updateVersion: string | null;
    revealed: boolean;
    onOpen: (modId: number) => void;
    onReveal: (modId: number) => void;
}

const BrowseCard = memo(function BrowseCard({ gameId, mod, installedVersion, installedEnabled, updateVersion, revealed, onOpen, onReveal }: BrowseCardProps) {
    const { t, locale } = useI18n();
    const job = useTrackedJob(gameId, mod.modId, null);
    const hidden = mod.adult && !revealed;
    let flag: ModFlag | null = null;
    const progress = typeof job?.progress === 'number' ? job.progress : null;
    if (isJobActive(job)) flag = { tone: 'busy', label: progress !== null ? t('mods.card.installingPercent', { percent: formatPercent(progress, locale) }) : t('mods.card.installing'), progress };
    else if (updateVersion) flag = { tone: 'update', label: t('mods.card.update', { version: updateVersion }) };
    else if (installedVersion !== null && !installedEnabled) flag = { tone: 'off', label: t('mods.card.off') };
    else if (installedVersion !== null) flag = { tone: 'installed', label: installedVersion ? t('mods.card.installedVersion', { version: installedVersion }) : t('mods.card.installed') };
    else if (!mod.available) flag = { tone: 'off', label: t('mods.card.unavailable') };
    else if (mod.adult) flag = { tone: 'off', label: t('mods.card.adult') };
    return (
        <ModCard
            pictureUrl={mod.pictureUrl}
            name={mod.name}
            by={mod.author || mod.uploaderName}
            summary={mod.summary}
            meta={t('mods.card.meta', { downloads: formatCompact(mod.downloads, locale), endorsements: formatCompact(mod.endorsements, locale) })}
            flag={flag}
            hidden={hidden}
            muted={!mod.available}
            onReveal={() => onReveal(mod.modId)}
            onOpen={() => onOpen(mod.modId)}
        />
    );
});
