import { useCallback, useEffect, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { ManagedGame, NexusFeed } from '@shared/types';
import { BlockButton, EmptyState, Input, Panel, SegTabs, Skeleton, toast } from '@/components/ui';
import { loaderName, loaderShort, loaderWarnings } from '@/components/game/modloaders';
import { isArchiveName } from '@/components/mods/archive-tree';
import { BlockNav } from '@/components/mods/BlockNav';
import { useInstallContext } from '@/components/mods/install-context';
import { LocalInstallDialog } from '@/components/mods/LocalInstallDialog';
import { ModDetailsDialog } from '@/components/mods/ModDetailsDialog';
import { parseModReference } from '@/components/mods/nexus';
import { Page } from '@/components/shell/Page';
import { skipToken, useActiveGame, useCommandMutation, useCommandQuery } from '@/data';
import { useI18n } from '@/i18n';
import { BrowseFeed, BrowseSearch, useDebounced } from './BrowseView';
import { CacheView } from './CacheView';
import { InstalledView } from './InstalledView';
import { ListsView } from './ListsView';
import { resolveModsRoute } from './mods-route';
import type { ModsTab } from './mods-route';

const FEEDS: readonly NexusFeed[] = ['trending', 'latestAdded', 'latestUpdated', 'tracked'];
const isFeed = (value: string | null): value is NexusFeed => FEEDS.includes(value as NexusFeed);

/** Cells of the one segmented strip, in the original app's order. */
type Cell = 'installed' | 'cache' | 'latestAdded' | 'trending' | 'latestUpdated' | 'tracked' | 'lists';
const CELL_PATHS: Record<Cell, string> = {
    installed: '/mods/installed',
    cache: '/mods/cache',
    latestAdded: '/mods/browse?feed=latestAdded',
    trending: '/mods/browse?feed=trending',
    latestUpdated: '/mods/browse?feed=latestUpdated',
    tracked: '/mods/browse?feed=tracked',
    lists: '/mods/lists',
};

/**
 * Mods area for the active game. Routes:
 *   /mods                     → Installed (or Trending when nothing is installed yet)
 *   /mods/<tab>               → installed | browse | lists | cache
 *   /mods/browse?feed=<feed>  → trending | latestAdded | latestUpdated | tracked
 *   ?q=<text>                 → Nexus search results replace the grid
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
                {isLoading ? (
                    <Skeleton className="h-64 rounded-[10px]" />
                ) : (
                    <Panel>
                        <EmptyState
                            title={t('pages.noGame')}
                            description={t('pages.noGameHint')}
                            action={<BlockNav to="/settings/games" variant="primary" size="sm" className="min-w-[220px]" title={t('pages.addGame')} subtitle={t('mods.page.addGameSub')} />}
                        />
                    </Panel>
                )}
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
    const dropDepth = useRef(0);
    const [dragging, setDragging] = useState(false);

    // Nexus search: the field writes ?q= (debounced, or at once on Find) so Back restores it.
    // Only when the typed text changes, and only if the URL differs: setSearchParams always
    // navigates (relative to the location it was created for), so calling it on every location
    // change used to undo redirects and leave /mods blank.
    const [input, setInput] = useState(() => params.get('q') ?? '');
    const debounced = useDebounced(input.trim(), 350);
    const latest = useRef({ params, setParams });
    useEffect(() => {
        latest.current = { params, setParams };
    });
    useEffect(() => {
        const { params: current, setParams: write } = latest.current;
        if ((current.get('q') ?? '') === debounced) return;
        write(
            (prev) => {
                const next = new URLSearchParams(prev);
                if (debounced) next.set('q', debounced);
                else next.delete('q');
                return next;
            },
            { replace: true },
        );
    }, [debounced]);
    const query = input.trim() ? (params.get('q') ?? '') : '';

    const modParam = Number(params.get('mod'));
    const detailsId = Number.isInteger(modParam) && modParam > 0 ? modParam : null;
    const openDetails = useCallback(
        (modId: number) =>
            setParams((prev) => {
                const next = new URLSearchParams(prev);
                next.set('mod', String(modId));
                return next;
            }),
        [setParams],
    );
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
                        action={<BlockNav to="/settings/games" variant="primary" size="sm" className="min-w-[220px]" title={t('mods.invalidGame.action')} subtitle={t('mods.invalidGame.actionSub')} />}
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
    const pending = route.kind !== 'tab';
    const tab: ModsTab = route.kind === 'tab' ? route.tab : 'installed';

    const feedParam = params.get('feed');
    const feed: NexusFeed = isFeed(feedParam) ? feedParam : 'trending';
    const searching = Boolean(game.nexusSlug) && query.length > 0;
    const activeCell: Cell | '' = searching || pending ? '' : tab === 'browse' ? feed : tab;
    const modRef = game.nexusSlug ? parseModReference(input, game.nexusSlug) : null;

    const installFromFile = () => pick.mutate();
    const goTo = (cell: Cell) => {
        setInput('');
        navigate(CELL_PATHS[cell]);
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

    const isFileDrag = (e: DragEvent) => Array.from(e.dataTransfer.types).includes('Files');
    const onDragEnter = (e: DragEvent) => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        dropDepth.current++;
        setDragging(true);
    };
    const onDragLeave = (e: DragEvent) => {
        if (!isFileDrag(e)) return;
        dropDepth.current = Math.max(0, dropDepth.current - 1);
        if (dropDepth.current === 0) setDragging(false);
    };
    const onDragOver = (e: DragEvent) => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
    };
    const onDrop = (e: DragEvent) => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        dropDepth.current = 0;
        setDragging(false);
        const files = Array.from(e.dataTransfer.files);
        if (files.length !== 1) return void toast.warning(t('mods.drop.multiple'));
        const file = files[0];
        if (!file || !isArchiveName(file.name)) return void toast.warning(t('mods.drop.unsupported'));
        let path = '';
        try {
            path = window.api.pathForFile(file);
        } catch {
            path = '';
        }
        if (!path) return void toast.error(t('mods.local.previewFailed'));
        setArchivePath(path);
    };

    const installedCount = mods.data?.length ?? 0;
    const warnings = loaderWarnings(game, mods.data ?? []);
    const cells: { value: Cell; label: string }[] = [
        { value: 'installed', label: mods.data ? `${t('mods.tabs.installed')} · ${installedCount}` : t('mods.tabs.installed') },
        { value: 'cache', label: t('mods.tabs.cache') },
        ...(game.nexusSlug
            ? ([
                  { value: 'latestAdded', label: t('mods.tabs.latest') },
                  { value: 'trending', label: t('mods.tabs.trending') },
                  { value: 'latestUpdated', label: t('mods.tabs.updated') },
                  { value: 'tracked', label: t('mods.tabs.tracked') },
              ] as const)
            : []),
        { value: 'lists', label: t('mods.tabs.lists') },
    ];

    return (
        <div className="relative min-h-full" onDragEnter={onDragEnter} onDragLeave={onDragLeave} onDragOver={onDragOver} onDrop={onDrop}>
            <Page className="gap-3.5 pt-[22px]">
                <p className="text-right text-sm text-muted">
                    {game.nexusSlug ? (
                        <>
                            {t('mods.page.powered')} <span className="font-bold text-acc-text">{t('app.nexus')}</span>
                        </>
                    ) : (
                        t('mods.browse.noNexus', { game: game.name })
                    )}
                </p>
                <div className="flex items-center gap-3.5">
                    <BlockButton
                        variant="primary"
                        size="sm"
                        className="w-[250px] shrink-0 max-[1100px]:w-[200px]"
                        title={t('mods.page.addFromZip')}
                        loading={pick.isPending}
                        onClick={installFromFile}
                    />
                    {game.nexusSlug ? (
                        <>
                            <Input
                                value={input}
                                onChange={(e) => setInput(e.target.value.slice(0, 100))}
                                placeholder={t('mods.browse.searchPlaceholder')}
                                aria-label={t('mods.browse.searchLabel')}
                                containerClassName="flex-1"
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') find();
                                    if (e.key === 'Escape' && input) {
                                        e.stopPropagation();
                                        setInput('');
                                    }
                                }}
                            />
                            <BlockButton variant="primary" size="sm" className="w-24 shrink-0" title={t('mods.page.find')} disabled={!input.trim()} onClick={find} />
                        </>
                    ) : (
                        <p className="min-w-0 flex-1 text-muted">{t('mods.browse.noNexusHint')}</p>
                    )}
                </div>
                <SegTabs<Cell | ''> aria-label={t('mods.page.viewsLabel')} value={activeCell} onValueChange={(v) => (v ? goTo(v) : undefined)} items={cells} />

                {modRef ? (
                    <Panel className="flex flex-wrap items-center gap-4 py-3 pr-3 pl-5">
                        <p className="min-w-0 flex-1">
                            <span className="font-extrabold text-heading">{t('mods.browse.openById', { id: modRef })}</span>
                            <span className="text-muted"> · {t('mods.browse.openByIdHint')}</span>
                        </p>
                        <BlockButton size="xs" variant="primary" title={t('mods.browse.openByIdAction')} onClick={() => openDetails(modRef)} />
                    </Panel>
                ) : null}

                {(tab === 'installed' || tab === 'browse') && !searching
                    ? warnings.map(({ kind, required, affected }) => {
                          const loader = loaderShort(t, kind);
                          return (
                              <Panel key={kind} role="status" data-loader={kind} className="flex flex-wrap items-center gap-4 py-3 pr-3 pl-5">
                                  <p className="min-w-0 flex-1">
                                      <span className="font-extrabold text-warning-ink">{t('mods.loader.title', { loader })}</span>{' '}
                                      <span className="text-muted">
                                          {affected ? t('mods.loader.affected', { count: affected }) : null}{' '}
                                          {required ? t('mods.loader.body', { game: game.name, name: loaderName(t, kind) }) : t('mods.loader.bodyOptional')}
                                      </span>
                                  </p>
                                  <BlockNav to="/play" size="sm" variant="primary" title={t('mods.loader.action', { loader })} subtitle={t('mods.loader.actionSub')} />
                              </Panel>
                          );
                      })
                    : null}

                <div className="mt-2">
                    {pending ? (
                        <Skeleton className="h-64 rounded-[10px]" />
                    ) : searching ? (
                        <BrowseSearch key={query} ctx={ctx} query={query} onOpen={openDetails} />
                    ) : tab === 'installed' ? (
                        <InstalledView game={game} ctx={ctx} onOpenDetails={openDetails} onInstallFile={installFromFile} onBrowse={() => goTo('trending')} picking={pick.isPending} />
                    ) : tab === 'browse' ? (
                        <BrowseFeed key={feed} ctx={ctx} feed={feed} onOpen={openDetails} onInstallFile={installFromFile} />
                    ) : tab === 'lists' ? (
                        <ListsView game={game} />
                    ) : (
                        <CacheView game={game} />
                    )}
                </div>
            </Page>

            {dragging ? (
                <div className="pointer-events-none fixed inset-x-0 top-[calc(var(--titlebar-h)+var(--nav-h))] bottom-[var(--footer-h)] z-40 flex animate-fade-in bg-[color-mix(in_oklab,var(--c-body)_70%,transparent)] p-8">
                    <div className="umh-panel flex flex-1 flex-col items-center justify-center gap-1 border-dashed text-center">
                        <p className="umh-h1">{t('mods.drop.title')}</p>
                        <p className="text-lg text-muted">{t('mods.drop.hint')}</p>
                    </div>
                </div>
            ) : null}

            <LocalInstallDialog game={game} archivePath={archivePath} onClose={() => setArchivePath(null)} />
            {detailsId !== null && game.nexusSlug ? <ModDetailsDialog key={detailsId} ctx={ctx} modId={detailsId} open onOpenChange={(open) => (open ? undefined : closeDetails())} /> : null}
        </div>
    );
}
