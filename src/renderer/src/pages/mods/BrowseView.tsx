import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, ArrowUpCircle, CalendarClock, CheckCircle2, Compass, Download, Eye, FileUp, Gauge, KeyRound, Search, SearchX, ThumbsUp, X } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery } from '@tanstack/react-query';
import type { NexusFeed, NexusMod } from '@shared/types';
import { Badge, Button, EmptyState, ErrorState, IconButton, Input, Skeleton, Spinner, Tabs, TabsList, TabsTrigger } from '@/components/ui';
import { PlainText } from '@/components/safe';
import { useAdultReveal } from '@/components/mods/install-context';
import type { InstallContext } from '@/components/mods/install-context';
import { isJobActive, useTrackedJob } from '@/components/mods/install-tracker';
import { ModArt } from '@/components/mods/ModArt';
import { parseModReference } from '@/components/mods/nexus';
import { useProgressive } from '@/components/mods/useProgressive';
import { invokeCommand, queryKeys, useCommandQuery } from '@/data';
import { isApiError } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatCompact, formatNumber, formatRelative } from '@/lib/format';
import { useI18n } from '@/i18n';
import { matchUpdates } from './installed-logic';

const FEEDS: readonly NexusFeed[] = ['trending', 'latestAdded', 'latestUpdated', 'tracked'];
const PAGE = 40;

function isFeed(value: string | null): value is NexusFeed {
    return FEEDS.includes(value as NexusFeed);
}

export function useDebounced<T>(value: T, ms: number): T {
    const [debounced, setDebounced] = useState(value);
    useEffect(() => {
        const timer = window.setTimeout(() => setDebounced(value), ms);
        return () => window.clearTimeout(timer);
    }, [value, ms]);
    return debounced;
}

export interface BrowseViewProps {
    ctx: InstallContext;
    onOpenDetails: (modId: number) => void;
    onInstallFile: () => void;
}

export function BrowseView({ ctx, onOpenDetails, onInstallFile }: BrowseViewProps) {
    const { t } = useI18n();
    const { game } = ctx;
    const [params, setParams] = useSearchParams();
    const feedParam = params.get('feed');
    const feed: NexusFeed = isFeed(feedParam) ? feedParam : 'trending';
    const [input, setInput] = useState(() => params.get('q') ?? '');
    const query = useDebounced(input.trim(), 350);

    // Keep ?q= in the URL so Back / reopening the tab restores the search.
    useEffect(() => {
        setParams(
            (prev) => {
                const next = new URLSearchParams(prev);
                if (query) next.set('q', query);
                else next.delete('q');
                return next;
            },
            { replace: true },
        );
    }, [query, setParams]);

    const setFeed = (value: NexusFeed) => {
        setInput('');
        setParams(
            (prev) => {
                const next = new URLSearchParams(prev);
                next.set('feed', value);
                next.delete('q');
                return next;
            },
            { replace: true },
        );
    };

    if (!game.nexusSlug) {
        return (
            <EmptyState
                icon={Compass}
                title={t('mods.browse.noNexus', { game: game.name })}
                description={t('mods.browse.noNexusHint')}
                action={
                    <Button variant="primary" icon={FileUp} onClick={onInstallFile}>
                        {t('mods.installFromFile')}
                    </Button>
                }
            />
        );
    }

    const searching = query.length > 0;
    const modRef = parseModReference(input, game.nexusSlug);

    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-3">
                <Input
                    icon={Search}
                    value={input}
                    onChange={(e) => setInput(e.target.value.slice(0, 100))}
                    placeholder={t('mods.browse.searchPlaceholder')}
                    aria-label={t('mods.browse.searchLabel')}
                    containerClassName="min-w-56 flex-1 max-w-xl"
                    onKeyDown={(e) => {
                        if (e.key === 'Enter' && modRef) onOpenDetails(modRef);
                        if (e.key === 'Escape' && input) {
                            e.stopPropagation();
                            setInput('');
                        }
                    }}
                    trailing={input ? <IconButton icon={X} size="xs" label={t('common.clear')} tooltip={false} onClick={() => setInput('')} /> : null}
                />
                <Tabs value={searching ? '' : feed} onValueChange={(v) => setFeed(v as NexusFeed)} variant="pills">
                    <TabsList aria-label={t('mods.browse.feedLabel')}>
                        {FEEDS.map((f) => (
                            <TabsTrigger key={f} value={f}>
                                {t(`mods.browse.feeds.${f}`)}
                            </TabsTrigger>
                        ))}
                    </TabsList>
                </Tabs>
            </div>

            {modRef ? (
                <button
                    type="button"
                    onClick={() => onOpenDetails(modRef)}
                    className="flex items-center gap-3 rounded-xl border border-primary/40 bg-primary/10 px-4 py-3 text-left transition-colors hover:bg-primary/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                >
                    <ArrowRight className="size-4 text-primary-ink" aria-hidden />
                    <span className="flex-1">
                        <span className="block text-sm font-semibold text-fg">{t('mods.browse.openById', { id: modRef })}</span>
                        <span className="block text-xs text-fg-muted">{t('mods.browse.openByIdHint')}</span>
                    </span>
                </button>
            ) : null}

            {searching ? (
                <SearchResults key={query} ctx={ctx} query={query} onOpen={onOpenDetails} />
            ) : !ctx.hasKey ? (
                <EmptyState
                    icon={KeyRound}
                    title={t('mods.browse.noKey')}
                    description={t('mods.browse.noKeyHint')}
                    action={
                        <Button asChild variant="primary">
                            <Link to="/settings/nexus">
                                <KeyRound className="size-4" aria-hidden />
                                {t('mods.browse.connect')}
                            </Link>
                        </Button>
                    }
                />
            ) : (
                <FeedResults key={feed} ctx={ctx} feed={feed} onOpen={onOpenDetails} />
            )}
        </div>
    );
}

// ───────────────────────────── results ─────────────────────────────

function NexusErrorState({ error, onRetry, retrying }: { error: unknown; onRetry: () => void; retrying: boolean }) {
    const { t } = useI18n();
    if (isApiError(error) && (error.code === 'NEXUS_NO_KEY' || error.code === 'NEXUS_KEY_INVALID')) {
        return (
            <EmptyState
                icon={KeyRound}
                title={t('mods.browse.noKey')}
                description={error.message}
                action={
                    <Button asChild variant="primary">
                        <Link to="/settings/nexus">{t('mods.browse.connect')}</Link>
                    </Button>
                }
            />
        );
    }
    if (isApiError(error) && error.code === 'NEXUS_RATE_LIMITED') {
        return <EmptyState icon={Gauge} title={t('mods.browse.rateLimited')} description={t('mods.browse.rateLimitedHint')} action={<Button onClick={onRetry} loading={retrying}>{t('common.retry')}</Button>} />;
    }
    return <ErrorState error={error} onRetry={onRetry} retrying={retrying} />;
}

function GridSkeleton({ count = 8 }: { count?: number }) {
    return (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3" aria-busy>
            {Array.from({ length: count }, (_, i) => (
                <div key={i} className="overflow-hidden rounded-xl border border-line bg-surface-1">
                    <Skeleton className="aspect-video rounded-none" />
                    <div className="flex flex-col gap-2 p-3">
                        <Skeleton className="h-4 w-4/5" />
                        <Skeleton className="h-3 w-1/3" />
                        <Skeleton className="h-3 w-full" />
                        <Skeleton className="h-3 w-2/3" />
                    </div>
                </div>
            ))}
        </div>
    );
}

function FeedResults({ ctx, feed, onOpen }: { ctx: InstallContext; feed: NexusFeed; onOpen: (modId: number) => void }) {
    const { t } = useI18n();
    const result = useCommandQuery('nexus.feed', { gameId: ctx.game.id, feed });
    const mods = useMemo(() => dedupe(result.data ?? []), [result.data]);
    const { limit, sentinelRef } = useProgressive(mods.length, PAGE, feed);
    if (result.isLoading) return <GridSkeleton />;
    if (result.isError) return <NexusErrorState error={result.error} onRetry={() => void result.refetch()} retrying={result.isFetching} />;
    if (mods.length === 0) {
        return feed === 'tracked' ? (
            <EmptyState icon={Compass} title={t('mods.browse.emptyTracked')} description={t('mods.browse.emptyTrackedHint')} />
        ) : (
            <EmptyState icon={Compass} title={t('mods.browse.emptyFeed')} />
        );
    }
    return (
        <>
            <ModGrid ctx={ctx} mods={mods.slice(0, limit)} onOpen={onOpen} />
            {limit < mods.length ? (
                <div ref={sentinelRef} className="flex justify-center py-4">
                    <Spinner className="text-fg-subtle" />
                </div>
            ) : null}
        </>
    );
}

function SearchResults({ ctx, query, onOpen }: { ctx: InstallContext; query: string; onOpen: (modId: number) => void }) {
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

    if (search.isLoading) return <GridSkeleton />;
    if (search.isError && mods.length === 0) return <NexusErrorState error={search.error} onRetry={() => void search.refetch()} retrying={search.isFetching} />;
    if (mods.length === 0) return <EmptyState icon={SearchX} title={t('mods.browse.noResults')} description={t('mods.browse.noResultsHint')} />;
    return (
        <>
            <p className="-mt-1 text-xs text-fg-muted" aria-live="polite">
                {t('mods.browse.results', { count: total, query })}
            </p>
            <ModGrid ctx={ctx} mods={mods} onOpen={onOpen} />
            {hasNextPage ? (
                <div ref={sentinelRef} className="flex justify-center py-4">
                    <Button onClick={() => void fetchNextPage()} loading={isFetchingNextPage}>
                        {t('mods.browse.loadMore')}
                    </Button>
                </div>
            ) : null}
        </>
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
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3">
            {mods.map((mod) => {
                const installed = ctx.installed.get(mod.modId);
                const status = installed ? (installed.key && updates.has(installed.key) ? 'update' : 'installed') : null;
                return (
                    <ModCard
                        key={mod.modId}
                        gameId={ctx.game.id}
                        mod={mod}
                        status={status}
                        revealed={revealed.has(mod.modId)}
                        onOpen={onOpen}
                        onReveal={reveal}
                    />
                );
            })}
        </ul>
    );
}

interface ModCardProps {
    gameId: string;
    mod: NexusMod;
    status: 'installed' | 'update' | null;
    revealed: boolean;
    onOpen: (modId: number) => void;
    onReveal: (modId: number) => void;
}

const ModCard = memo(function ModCard({ gameId, mod, status, revealed, onOpen, onReveal }: ModCardProps) {
    const { t, locale } = useI18n();
    const job = useTrackedJob(gameId, mod.modId, null);
    const installing = isJobActive(job);
    const hidden = mod.adult && !revealed;
    return (
        <li
            className={cn(
                'group relative flex flex-col overflow-hidden rounded-xl border bg-surface-1 transition-colors hover:border-line-strong hover:bg-surface-2',
                'has-[[data-open]:focus-visible]:outline-2 has-[[data-open]:focus-visible]:outline-offset-2 has-[[data-open]:focus-visible]:outline-focus',
                status === 'installed' ? 'border-success/35' : status === 'update' ? 'border-info/45' : 'border-line',
                !mod.available && 'opacity-60',
            )}
        >
            <div className="relative aspect-video">
                <ModArt url={mod.pictureUrl} blurred={hidden} className="size-full" />
                <div className="pointer-events-none absolute top-2 left-2 flex flex-wrap gap-1">
                    {installing ? (
                        <Badge tone="primary" className="bg-surface-1/90 backdrop-blur">
                            <Spinner size="xs" />
                            {t('mods.browse.installing')}
                        </Badge>
                    ) : status === 'update' ? (
                        <Badge tone="info" icon={ArrowUpCircle} className="bg-surface-1/90 backdrop-blur">
                            {t('mods.browse.updateAvailable')}
                        </Badge>
                    ) : status === 'installed' ? (
                        <Badge tone="success" icon={CheckCircle2} className="bg-surface-1/90 backdrop-blur">
                            {t('mods.browse.installed')}
                        </Badge>
                    ) : null}
                    {mod.adult ? (
                        <Badge tone="warning" className="bg-surface-1/90 backdrop-blur">
                            {t('mods.browse.adult')}
                        </Badge>
                    ) : null}
                    {!mod.available ? <Badge className="bg-surface-1/90">{t('mods.browse.unavailable')}</Badge> : null}
                </div>
                {hidden ? (
                    <div className="absolute inset-0 z-10 flex items-center justify-center">
                        <Button size="sm" icon={Eye} onClick={() => onReveal(mod.modId)}>
                            {t('mods.browse.reveal')}
                        </Button>
                    </div>
                ) : null}
            </div>
            <div className="flex flex-1 flex-col gap-1 p-3">
                <h3 className="text-sm leading-snug font-semibold text-fg">
                    <button
                        type="button"
                        data-open
                        onClick={() => onOpen(mod.modId)}
                        className="text-left after:absolute after:inset-0 after:content-[''] focus-visible:outline-none"
                    >
                        <PlainText text={mod.name} lines={2} />
                    </button>
                </h3>
                <PlainText as="p" text={t('mods.browse.by', { author: mod.author || mod.uploaderName })} lines={1} className="text-xs text-fg-subtle" />
                <PlainText as="p" text={mod.summary} lines={2} className="text-xs text-fg-muted" />
                <div className="mt-auto flex items-center gap-3 pt-2 text-2xs text-fg-subtle tabular">
                    <span className="flex items-center gap-1" title={`${t('mods.browse.downloads')}: ${formatNumber(mod.downloads, locale)}`}>
                        <Download className="size-3" aria-hidden />
                        <span className="sr-only">{t('mods.browse.downloads')}</span>
                        {formatCompact(mod.downloads, locale)}
                    </span>
                    <span className="flex items-center gap-1" title={`${t('mods.browse.endorsements')}: ${formatNumber(mod.endorsements, locale)}`}>
                        <ThumbsUp className="size-3" aria-hidden />
                        <span className="sr-only">{t('mods.browse.endorsements')}</span>
                        {formatCompact(mod.endorsements, locale)}
                    </span>
                    <span className="ml-auto flex min-w-0 items-center gap-1 truncate">
                        <CalendarClock className="size-3 shrink-0" aria-hidden />
                        <span className="truncate">{t('mods.browse.updated', { time: formatRelative(mod.updatedAt, locale) })}</span>
                    </span>
                </div>
            </div>
        </li>
    );
});
