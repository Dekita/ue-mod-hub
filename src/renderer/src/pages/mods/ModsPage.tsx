/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/mods/ModsPage.tsx
* 
* Renders the Mods area shell with its segmented tab strip and routes between installed, browse and
* cache views.
* 
*/
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { ManagedGame, NexusBrowsePeriod, NexusBrowseSort, NexusFeed, NexusMod } from '@shared/types';
import { BlockButton, BlockLink, EmptyState, Panel, SearchInput, SegNav, Skeleton } from '@/components/ui';
import { loaderName, loaderShort, loaderWarnings } from '@/components/game/modloaders';
import { useInstallContext } from '@/components/mods/install-context';
import { LocalInstallDialog } from '@/components/mods/LocalInstallDialog';
import { ModDetails } from '@/components/mods/ModDetails';
import { parseModReference } from '@/components/mods/nexus';
import { Page } from '@/components/shell/Page';
import { skipToken, useActiveGame, useCommandMutation, useCommandQuery, useDroppedModArchive } from '@/data';
import { useI18n } from '@/i18n';
import { BrowseList, BrowseTracked } from './BrowseView';
import { browseView, readLayout, saveLayout, withViewParam } from './browse-logic';
import type { BrowseLayout, BrowsePreset } from './browse-logic';
import { CacheView } from './CacheView';
import { InstalledView } from './InstalledView';
import { resolveModsRoute } from './mods-route';
import { useSearchField } from './useSearchField';
import type { ModsTab } from './mods-route';

const FEEDS: readonly NexusFeed[] = ['trending', 'latestAdded', 'latestUpdated', 'tracked'];
const isFeed = (value: string | null): value is NexusFeed => FEEDS.includes(value as NexusFeed);

/** Cells of the one segmented strip, in the original app's order. */
type Cell = 'installed' | 'cache' | 'latestAdded' | 'trending' | 'latestUpdated' | 'tracked';
const CELL_PATHS: Record<Cell, string> = {
    installed: '/mods/installed',
    cache: '/mods/cache',
    latestAdded: '/mods/browse?feed=latestAdded',
    trending: '/mods/browse?feed=trending',
    latestUpdated: '/mods/browse?feed=latestUpdated',
    tracked: '/mods/browse?feed=tracked',
};

/**
 * Mods area for the active game. Routes:
 *   /mods                     → Installed (or Trending when nothing is installed yet)
 *   /mods/<tab>               → installed | browse | cache
 *   /mods/lists               → the Collections page (where that tab moved to)
 *   /mods/browse?feed=<feed>  → trending | latestAdded | latestUpdated | tracked
 *   ?q=<text>                 → Nexus search results replace the grid
 *   ?sort=<sort>&period=<n>   → the browse list's order and time range (absent: the feed's own)
 *   /mods/nexus/<modId>       → deep link to a mod's details (opens over Browse)
 *   ?mod=<modId>              → details dialog over the current view (keeps its scroll position)
 */
export function ModsPage() {
    const { t } = useI18n();
    const params = useParams();
    const { game, isLoading } = useActiveGame();
    const splat = params['*'] ?? '';

    const deepLink = /^nexus\/(\d{1,9})\/?$/.exec(splat);
    if (deepLink) return <Navigate to={`/mods/browse?mod=${deepLink[1]}`} replace />;
    // Collections were a tab here once: old links and bookmarks still land on them.
    if (/^lists\/?$/.test(splat)) return <Navigate to="/collections" replace />;

    if (!game && isLoading) {
        return (
            <Page>
                <Skeleton className="h-64 rounded-[10px]" />
            </Page>
        );
    }

    if (!game) {
        return (
            <Page>
                <Panel>
                    <EmptyState
                        title={t('pages.noGame')}
                        description={t('pages.noGameHint')}
                        action={<BlockLink to="/settings/games" variant="primary" size="md" tooltip={t('tips.mods.addGame')} title={t('pages.addGame')} subtitle={t('mods.page.addGameSub')} />}
                    />
                </Panel>
            </Page>
        );
    }
    return <ModsArea key={game.id} game={game} splat={splat} />;
}

function ModsArea({ game, splat }: { game: ManagedGame; splat: string }) {
    const { t } = useI18n();
    const navigate = useNavigate();
    const [params, setParams] = useSearchParams();
    const mods = useCommandQuery('mods.list', game.valid ? { gameId: game.id } : skipToken);
    const ctx = useInstallContext(game);
    const [archivePath, setArchivePath] = useState<string | null>(null);
    const pick = useCommandMutation('mods.pickLocalArchive', { onSuccess: (path) => (path ? setArchivePath(path) : undefined) });
    // An archive dropped anywhere on the window (see GlobalDrop) opens here.
    const dropped = useDroppedModArchive((s) => s.path);
    const takeDropped = useDroppedModArchive((s) => s.set);
    useEffect(() => {
        if (!dropped || !game) return;
        setArchivePath(dropped);
        takeDropped(null);
    }, [dropped, game, takeDropped]);

    // Nexus search: the field writes ?q= (debounced, or at once on Find) so Back restores it.
    const [input, setInput, query] = useSearchField('q', 350);

    const modParam = Number(params.get('mod'));
    const detailsId = Number.isInteger(modParam) && modParam > 0 ? modParam : null;
    // The list entry a dialog was opened from: its title and picture show while the details load.
    const [openedFrom, setOpenedFrom] = useState<NexusMod | null>(null);
    // The list it was opened from, in its order on screen: the dialog steps through it.
    const [openedList, setOpenedList] = useState<readonly NexusMod[] | null>(null);
    // The mod last stepped to: a held arrow key steps again before the URL has caught up.
    const steppedTo = useRef<number | null>(null);
    const openDetails = useCallback(
        (modId: number, from?: NexusMod, list?: readonly NexusMod[]) => {
            steppedTo.current = null;
            setOpenedFrom(from ?? null);
            setOpenedList(list ?? null);
            setParams((prev) => {
                const next = new URLSearchParams(prev);
                next.set('mod', String(modId));
                return next;
            });
        },
        [setParams],
    );
    // Stepping replaces the history entry, so Back closes the dialog rather than walking every mod seen.
    const stepDetails = useCallback(
        (by: 1 | -1) => {
            const list = openedList ?? [];
            const at = list.findIndex((m) => m.modId === (steppedTo.current ?? detailsId));
            const mod = at < 0 ? undefined : list[at + by];
            if (!mod) return;
            steppedTo.current = mod.modId;
            setOpenedFrom(mod);
            setParams(
                (prev) => {
                    const next = new URLSearchParams(prev);
                    next.set('mod', String(mod.modId));
                    return next;
                },
                { replace: true },
            );
        },
        [setParams, openedList, detailsId],
    );
    const detailsNav = useMemo(() => {
        const index = openedList && detailsId !== null ? openedList.findIndex((m) => m.modId === detailsId) : -1;
        if (!openedList || index < 0) return null;
        return {
            index,
            count: openedList.length,
            onPrevious: index > 0 ? () => stepDetails(-1) : null,
            onNext: index < openedList.length - 1 ? () => stepDetails(1) : null,
        };
    }, [openedList, detailsId, stepDetails]);
    const [layout, setLayoutState] = useState<BrowseLayout>(() => readLayout());
    const setLayout = (next: BrowseLayout) => {
        setLayoutState(next);
        saveLayout(next);
    };
    const closeDetails = () =>
        setParams(
            (prev) => {
                const next = new URLSearchParams(prev);
                next.delete('mod');
                return next;
            },
            { replace: true },
        );

    if (!game.valid) {
        return (
            <Page>
                <Panel>
                    <EmptyState
                        title={t('mods.invalidGame.title', { game: game.name })}
                        description={t('mods.invalidGame.body')}
                        action={<BlockLink to="/settings/games" variant="primary" size="md" tooltip={t('tips.mods.fixGame')} title={t('mods.invalidGame.action')} subtitle={t('mods.invalidGame.actionSub')} />}
                    />
                </Panel>
            </Page>
        );
    }

    // The index (/mods) renders its view in place rather than redirecting (see resolveModsRoute).
    const route = resolveModsRoute(
        splat,
        mods.isSuccess ? { status: 'success', count: mods.data.length } : mods.isError ? { status: 'error' } : { status: 'pending' },
        Boolean(game.nexusSlug),
    );
    const pending = route.kind === 'pending';
    const tab: ModsTab = route.kind === 'tab' ? route.tab : 'installed';

    const feedParam = params.get('feed');
    const feed: NexusFeed = isFeed(feedParam) ? feedParam : 'trending';
    const searching = Boolean(game.nexusSlug) && query.length > 0;
    const preset: BrowsePreset = searching ? 'search' : feed === 'tracked' ? 'trending' : feed;
    const view = browseView(preset, params);
    const setView = (name: 'sort' | 'period', value: NexusBrowseSort | NexusBrowsePeriod) => setParams((prev) => withViewParam(prev, preset, name, value), { replace: true });
    const activeCell: Cell | '' = searching || pending ? '' : tab === 'browse' ? feed : tab;
    const modRef = game.nexusSlug ? parseModReference(input, game.nexusSlug) : null;

    const installFromFile = () => pick.mutate();
    const goTo = (cell: Cell) => {
        setInput('');
        void navigate(CELL_PATHS[cell]);
    };
    const find = () => {
        if (modRef) return openDetails(modRef);
        const text = input.trim();
        if (!text) return;
        setParams((prev) => {
            const next = new URLSearchParams(prev);
            next.set('q', text);
            return next;
        });
    };


    const installedCount = mods.data?.length ?? 0;
    const warnings = loaderWarnings(game, mods.data ?? []);
    const cells: { value: Cell; label: string; to: string }[] = [
        { value: 'installed' as const, label: mods.data ? `${t('mods.tabs.installed')} · ${installedCount}` : t('mods.tabs.installed') },
        { value: 'cache' as const, label: t('mods.tabs.cache') },
        ...(game.nexusSlug
            ? [
                  { value: 'latestAdded' as const, label: t('mods.tabs.latest') },
                  { value: 'trending' as const, label: t('mods.tabs.trending') },
                  { value: 'latestUpdated' as const, label: t('mods.tabs.updated') },
                  { value: 'tracked' as const, label: t('mods.tabs.tracked') },
              ]
            : []),
    ].map((cell) => ({ ...cell, to: CELL_PATHS[cell.value] }));

    return (
        <div className="relative min-h-full">
            <Page>
                <div className="flex items-center gap-3">
                    <BlockButton
                        variant="primary"
                        size="sm"
                        className="min-w-[200px] shrink-0"
                        tooltip={t('tips.mods.addFromZip')}
                        title={t('mods.page.addFromZip')}
                        loading={pick.isPending}
                        onClick={installFromFile}
                    />
                    {game.nexusSlug ? (
                        <>
                            <SearchInput
                                value={input}
                                onValueChange={(v) => setInput(v.slice(0, 100))}
                                placeholder={t('mods.browse.searchPlaceholder')}
                                aria-label={t('mods.browse.searchLabel')}
                                clearLabel={t('common.clear')}
                                containerClassName="flex-1"
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') find();
                                }}
                            />
                            <BlockButton variant="primary" size="sm" className="w-24 shrink-0" tooltip={t('tips.mods.find')} title={t('mods.page.find')} disabled={!input.trim()} onClick={find} />
                        </>
                    ) : (
                        <p className="min-w-0 flex-1 text-muted">
                            {t('mods.browse.noNexus', { game: game.name })}. {t('mods.browse.noNexusHint')}
                        </p>
                    )}
                </div>
                {/* Route links, not tabs: each cell loads a view, so arrow keys must not activate them in passing. */}
                <SegNav<Cell> aria-label={t('mods.page.viewsLabel')} value={activeCell} onNavigate={() => setInput('')} items={cells} />

                {modRef ? (
                    <Panel padding="row" className="flex flex-wrap items-center gap-4">
                        <p className="min-w-0 flex-1">
                            <span className="font-extrabold text-heading">{t('mods.browse.openById', { id: modRef })}</span>
                            <span className="text-muted"> · {t('mods.browse.openByIdHint')}</span>
                        </p>
                        <BlockButton size="xs" variant="primary" tooltip={t('tips.mods.openById')} title={t('mods.browse.openByIdAction')} onClick={() => openDetails(modRef)} />
                    </Panel>
                ) : null}

                {(tab === 'installed' || tab === 'browse') && !searching
                    ? warnings.map(({ kind, required, affected }) => {
                          const loader = loaderShort(t, kind);
                          return (
                              <Panel key={kind} role="status" data-loader={kind} padding="row" className="flex flex-wrap items-center gap-4">
                                  <p className="min-w-0 flex-1">
                                      <span className="font-extrabold text-warning-ink">{t('mods.loader.title', { loader })}</span>{' '}
                                      <span className="text-muted">
                                          {affected ? t('mods.loader.affected', { count: affected }) : null}{' '}
                                          {required ? t('mods.loader.body', { game: game.name, name: loaderName(t, kind) }) : t('mods.loader.bodyOptional')}
                                      </span>
                                  </p>
                                  <BlockLink to="/play" size="md" variant="primary" tooltip={t('tips.mods.loaderAction')} title={t('mods.loader.action', { loader })} subtitle={t('mods.loader.actionSub')} />
                              </Panel>
                          );
                      })
                    : null}

                <div>
                    {pending ? (
                        <Skeleton className="h-64 rounded-[10px]" />
                    ) : searching || (tab === 'browse' && feed !== 'tracked') ? (
                        <BrowseList
                            key={searching ? `q:${query}` : feed}
                            ctx={ctx}
                            query={searching ? query : ''}
                            sort={view.sort}
                            period={view.period}
                            layout={layout}
                            onSortChange={(value) => setView('sort', value)}
                            onPeriodChange={(value) => setView('period', value)}
                            onLayoutChange={setLayout}
                            onOpen={openDetails}
                            onInstallFile={installFromFile}
                        />
                    ) : tab === 'installed' ? (
                        <InstalledView game={game} ctx={ctx} onOpenDetails={openDetails} onInstallFile={installFromFile} onBrowse={() => goTo('trending')} picking={pick.isPending} />
                    ) : tab === 'browse' ? (
                        <BrowseTracked ctx={ctx} onOpen={openDetails} onInstallFile={installFromFile} />
                    ) : (
                        <CacheView game={game} />
                    )}
                </div>
                {/* Attribution sits at the foot of the page, so the page opens on its controls like the others. */}
                {game.nexusSlug ? (
                    <p className="text-center text-sm text-muted">
                        {t('mods.page.powered')} <span className="font-bold text-acc-text">{t('app.nexus')}</span>
                    </p>
                ) : null}
            </Page>

            <LocalInstallDialog game={game} archivePath={archivePath} onClose={() => setArchivePath(null)} />
            {detailsId !== null && game.nexusSlug ? (
                <ModDetails ctx={ctx} modId={detailsId} summary={openedFrom?.modId === detailsId ? openedFrom : null} nav={detailsNav} open onOpenChange={(open) => (open ? undefined : closeDetails())} />
            ) : null}
        </div>
    );
}
