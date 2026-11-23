import { useDeferredValue, useState } from 'react';
import { Search, X } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import type { ManagedGame } from '@shared/types';
import {
    BlockButton,
    BlockLink,
    Caret,
    DropdownMenu,
    DropdownMenuCheckboxItem,
    DropdownMenuContent,
    DropdownMenuLabel,
    DropdownMenuTrigger,
    EmptyState,
    ErrorState,
    FrameBox,
    IconButton,
    Input,
    Panel,
    SegTabs,
    Skeleton,
} from '@/components/ui';
import { Page, PageHeader } from '@/components/shell/Page';
import { GameArt } from '@/components/game/GameArt';
import { hasServerBrowser } from '@/components/game/labels';
import { ServerCard } from '@/components/servers/ServerCard';
import { ServerDetailsDialog } from '@/components/servers/ServerDetailsDialog';
import { DEFAULT_SERVER_FILTER, activeFilterCount, filterServers } from '@/components/servers/server-filter';
import type { ServerFilter, ServerSort } from '@/components/servers/server-filter';
import { queryKeys, useActiveGame, useCommandMutation, useCommandQuery, useSetActiveGame } from '@/data';
import { useT } from '@/i18n';

const GRID = 'grid grid-cols-1 gap-[22px] sm:grid-cols-2 lg:grid-cols-3';

/** Palworld community server browser; /servers/<id> opens a server's details. */
export function ServersPage() {
    const t = useT();
    const { game, games, isLoading } = useActiveGame();

    if (isLoading) {
        return (
            <Page className="gap-[18px] pt-7">
                <PageHeader title={t('servers.browserTitle')} description={t('servers.description')} />
                <ServerGridSkeleton />
            </Page>
        );
    }
    if (!game) {
        return (
            <Page>
                <PageHeader title={t('servers.title')} description={t('servers.description')} />
                <Panel>
                    <EmptyState
                        title={t('pages.noGame')}
                        description={t('pages.noGameHint')}
                        action={<BlockLink to="/settings/games" variant="primary" size="sm" title={t('pages.addGame')} />}
                    />
                </Panel>
            </Page>
        );
    }
    const palworldClient = games.find((g) => g.gameKey === 'palworld' && g.variant === 'game') ?? null;
    if (!hasServerBrowser(game)) return <NotAvailable game={game} palworldClient={palworldClient} />;
    if (game.variant === 'server') return <DedicatedServer game={game} palworldClient={palworldClient} />;
    return <ServerBrowser game={game} />;
}

function ServerBrowser({ game }: { game: ManagedGame }) {
    const t = useT();
    const navigate = useNavigate();
    const params = useParams();
    const queryClient = useQueryClient();
    const selectedId = params['*'] ? decodeURIComponent(params['*']) : null;
    const [filter, setFilter] = useState<ServerFilter>(DEFAULT_SERVER_FILTER);
    const query = useDeferredValue(filter.query);

    const servers = useCommandQuery('servers.list', { gameId: game.id });
    const refresh = useCommandMutation('servers.list', {
        onSuccess: (list, { gameId }) => queryClient.setQueryData(queryKeys.command('servers.list', { gameId }), list),
    });
    const onRefresh = () => refresh.mutate({ gameId: game.id, refresh: true });

    const all = servers.data ?? [];
    const visible = filterServers(all, { ...filter, query });
    const selected = selectedId ? (all.find((s) => s.id === selectedId) ?? null) : null;
    const filters = activeFilterCount(filter);
    const set = <K extends keyof ServerFilter>(key: K, value: ServerFilter[K]) => setFilter((f) => ({ ...f, [key]: value }));
    const totalPlayers = all.reduce((sum, s) => sum + (s.players ?? 0), 0);

    return (
        <Page className="gap-[18px] pt-7">
            <PageHeader
                title={t('servers.browserTitle')}
                facts={
                    servers.isSuccess && all.length
                        ? [
                              <>
                                  <em>{t('servers.factsListed', { count: all.length })}</em>
                                  {t('servers.factsListedSuffix')}
                              </>,
                              <>
                                  <em>{t('servers.factsPlayers', { count: totalPlayers })}</em>
                                  {t('servers.factsPlayersSuffix')}
                              </>,
                          ]
                        : [t('servers.description')]
                }
                actions={
                    <>
                        <Input
                            icon={Search}
                            value={filter.query}
                            onChange={(e) => set('query', e.target.value)}
                            placeholder={t('servers.search')}
                            aria-label={t('servers.search')}
                            containerClassName="w-[320px] max-[1000px]:w-[220px]"
                            maxLength={100}
                            trailing={filter.query ? <IconButton icon={X} size="xs" label={t('common.clear')} tooltip={false} onClick={() => set('query', '')} /> : null}
                        />
                        <BlockButton variant="primary" size="sm" title={t('servers.refresh')} onClick={onRefresh} loading={refresh.isPending} disabled={servers.isLoading} />
                    </>
                }
            >
                <div className="flex flex-wrap items-center gap-3.5">
                    <SegTabs<ServerSort>
                        aria-label={t('servers.sort.label')}
                        size="sm"
                        className="w-[420px] max-w-full"
                        value={filter.sort}
                        onValueChange={(v) => set('sort', v)}
                        items={[
                            { value: 'players', label: t('servers.sort.players') },
                            { value: 'name', label: t('servers.sort.name') },
                            { value: 'mods', label: t('servers.sort.mods') },
                        ]}
                    />
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <BlockButton size="xs" className="umh-blk-row" title={filters ? `${t('servers.filters.label')} · ${filters}` : t('servers.filters.label')}>
                                <Caret />
                            </BlockButton>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent>
                            <DropdownMenuLabel>{t('servers.filters.hide')}</DropdownMenuLabel>
                            <DropdownMenuCheckboxItem checked={filter.hideFull} onCheckedChange={(v) => set('hideFull', v)} onSelect={(e) => e.preventDefault()}>
                                {t('servers.filters.full')}
                            </DropdownMenuCheckboxItem>
                            <DropdownMenuCheckboxItem checked={filter.hideLocked} onCheckedChange={(v) => set('hideLocked', v)} onSelect={(e) => e.preventDefault()}>
                                {t('servers.filters.locked')}
                            </DropdownMenuCheckboxItem>
                            <DropdownMenuCheckboxItem checked={filter.hideModded} onCheckedChange={(v) => set('hideModded', v)} onSelect={(e) => e.preventDefault()}>
                                {t('servers.filters.modded')}
                            </DropdownMenuCheckboxItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                    {servers.isSuccess && (filter.query || filters) ? (
                        <span className="ml-auto text-sm text-muted" aria-live="polite">
                            {t('servers.shown', { shown: visible.length, total: all.length })}
                        </span>
                    ) : null}
                </div>
            </PageHeader>

            {!game.valid ? (
                <p role="note" className="text-base text-warning-ink">
                    {t('servers.invalidGame', { game: game.name })}{' '}
                    <Link to="/settings/games" className="umh-link">
                        {t('play.openGameSettings')}
                    </Link>
                </p>
            ) : null}

            {servers.isLoading ? (
                <ServerGridSkeleton />
            ) : servers.isError ? (
                <Panel>
                    <ErrorState title={t('servers.loadFailed')} error={servers.error} onRetry={onRefresh} retrying={refresh.isPending} />
                </Panel>
            ) : all.length === 0 ? (
                <Panel>
                    <EmptyState
                        title={t('servers.empty')}
                        description={t('servers.emptyHint')}
                        action={<BlockButton size="sm" title={t('servers.refresh')} onClick={onRefresh} loading={refresh.isPending} />}
                    />
                </Panel>
            ) : visible.length === 0 ? (
                <Panel>
                    <EmptyState
                        size="sm"
                        title={t('servers.noMatches')}
                        description={t('servers.noMatchesHint')}
                        action={<BlockButton size="sm" title={t('servers.clearFilters')} onClick={() => setFilter((f) => ({ ...DEFAULT_SERVER_FILTER, sort: f.sort }))} />}
                    />
                </Panel>
            ) : (
                <ul className={GRID} aria-label={t('servers.listLabel')}>
                    {visible.map((server) => (
                        <li key={server.id}>
                            <ServerCard server={server} />
                        </li>
                    ))}
                </ul>
            )}

            {selectedId && servers.isSuccess ? (
                <ServerDetailsDialog
                    game={game}
                    server={selected}
                    open
                    onOpenChange={(open) => (open ? undefined : navigate('/servers', { replace: true }))}
                    onRefresh={onRefresh}
                />
            ) : null}
        </Page>
    );
}

function ServerGridSkeleton() {
    const t = useT();
    return (
        <div className={GRID} aria-label={t('common.loading')}>
            {Array.from({ length: 6 }, (_, i) => (
                <Skeleton key={i} className="h-[300px] rounded-[10px]" />
            ))}
        </div>
    );
}

function SwitchToPalworld({ palworldClient, primary }: { palworldClient: ManagedGame | null; primary?: boolean }) {
    const t = useT();
    const setActive = useSetActiveGame();
    if (!palworldClient) return null;
    return (
        <BlockButton
            variant={primary ? 'primary' : 'default'}
            size="sm"
            title={t('servers.switchToPalworld')}
            onClick={() => setActive.mutate({ gameId: palworldClient.id })}
            loading={setActive.isPending}
        />
    );
}

function NotAvailable({ game, palworldClient }: { game: ManagedGame; palworldClient: ManagedGame | null }) {
    const t = useT();
    return (
        <Page>
            <PageHeader title={t('servers.title')} description={t('servers.description')} />
            <Panel>
                <EmptyState
                    title={t('servers.unavailable.title')}
                    description={t('servers.unavailable.body', { game: game.name })}
                    action={
                        <>
                            <SwitchToPalworld palworldClient={palworldClient} primary />
                            <BlockLink to="/play" size="sm" title={t('servers.backToPlay')} />
                        </>
                    }
                />
            </Panel>
        </Page>
    );
}

function DedicatedServer({ game, palworldClient }: { game: ManagedGame; palworldClient: ManagedGame | null }) {
    const t = useT();
    return (
        <Page>
            <PageHeader title={t('servers.browserTitle')} description={t('servers.description')} />
            <Panel>
                <EmptyState
                    media={
                        <FrameBox className="h-[110px] w-[200px]">
                            <GameArt gameKey={game.gameKey} name={game.name} className="size-full" />
                        </FrameBox>
                    }
                    title={t('servers.dedicated.title')}
                    description={t('servers.dedicated.body')}
                    action={
                        <>
                            <BlockLink to="/play" size="sm" variant={palworldClient ? 'default' : 'primary'} title={t('servers.dedicated.start')} />
                            <SwitchToPalworld palworldClient={palworldClient} primary />
                        </>
                    }
                />
            </Panel>
        </Page>
    );
}
