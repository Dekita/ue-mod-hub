import { useDeferredValue, useState } from 'react';
import { Gamepad2, Play, Plus, RefreshCw, Search, Server, SlidersHorizontal, X } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import type { ManagedGame } from '@shared/types';
import {
    Badge,
    Button,
    Card,
    DropdownMenu,
    DropdownMenuCheckboxItem,
    DropdownMenuContent,
    DropdownMenuLabel,
    DropdownMenuTrigger,
    EmptyState,
    ErrorState,
    IconButton,
    Input,
    Select,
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

/** Palworld community server browser; /servers/<id> opens a server's details. */
export function ServersPage() {
    const t = useT();
    const { game, games, isLoading } = useActiveGame();

    if (isLoading) {
        return (
            <Page width="wide">
                <PageHeader title={t('servers.title')} description={t('servers.description')} />
                <ServerGridSkeleton />
            </Page>
        );
    }
    if (!game) {
        return (
            <Page>
                <PageHeader title={t('servers.title')} description={t('servers.description')} />
                <EmptyState
                    icon={Gamepad2}
                    title={t('pages.noGame')}
                    description={t('pages.noGameHint')}
                    action={
                        <Button asChild variant="primary">
                            <Link to="/settings/games">
                                <Plus className="size-4" aria-hidden />
                                {t('pages.addGame')}
                            </Link>
                        </Button>
                    }
                />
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
        <Page width="wide">
            <PageHeader
                title={t('servers.title')}
                description={
                    servers.isSuccess && all.length
                        ? t('servers.summary', { count: all.length, players: totalPlayers })
                        : t('servers.description')
                }
                icon={<GameArt gameKey={game.gameKey} name={game.name} className="h-11 w-20 rounded-md border border-line" />}
                actions={
                    <Button icon={RefreshCw} onClick={onRefresh} loading={refresh.isPending} disabled={servers.isLoading}>
                        {t('servers.refresh')}
                    </Button>
                }
            >
                <div className="flex flex-wrap items-center gap-2">
                    <Input
                        icon={Search}
                        value={filter.query}
                        onChange={(e) => set('query', e.target.value)}
                        placeholder={t('servers.search')}
                        aria-label={t('servers.search')}
                        containerClassName="w-full max-w-xs flex-1 basis-56"
                        maxLength={100}
                        trailing={filter.query ? <IconButton icon={X} size="xs" label={t('common.clear')} tooltip={false} onClick={() => set('query', '')} /> : null}
                    />
                    <Select<ServerSort>
                        aria-label={t('servers.sort.label')}
                        className="w-44"
                        value={filter.sort}
                        onValueChange={(v) => set('sort', v)}
                        options={[
                            { value: 'players', label: t('servers.sort.players') },
                            { value: 'name', label: t('servers.sort.name') },
                            { value: 'mods', label: t('servers.sort.mods') },
                        ]}
                    />
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <Button icon={SlidersHorizontal} variant={filters ? 'outline' : 'secondary'}>
                                {t('servers.filters.label')}
                                {filters ? (
                                    <Badge tone="primary" className="ml-0.5">
                                        {filters}
                                    </Badge>
                                ) : null}
                            </Button>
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
                        <span className="text-xs text-fg-muted" aria-live="polite">
                            {t('servers.shown', { shown: visible.length, total: all.length })}
                        </span>
                    ) : null}
                </div>
            </PageHeader>

            {!game.valid ? (
                <div role="note" className="mb-4 rounded-lg border border-warning/30 bg-warning/10 px-4 py-2.5 text-sm text-warning-ink">
                    {t('servers.invalidGame', { game: game.name })}{' '}
                    <Link to="/settings/games" className="umh-link">
                        {t('play.openGameSettings')}
                    </Link>
                </div>
            ) : null}

            {servers.isLoading ? (
                <ServerGridSkeleton />
            ) : servers.isError ? (
                <Card>
                    <ErrorState title={t('servers.loadFailed')} error={servers.error} onRetry={onRefresh} retrying={refresh.isPending} />
                </Card>
            ) : all.length === 0 ? (
                <Card>
                    <EmptyState
                        icon={Server}
                        title={t('servers.empty')}
                        description={t('servers.emptyHint')}
                        action={
                            <Button icon={RefreshCw} onClick={onRefresh} loading={refresh.isPending}>
                                {t('servers.refresh')}
                            </Button>
                        }
                    />
                </Card>
            ) : visible.length === 0 ? (
                <Card>
                    <EmptyState
                        size="sm"
                        icon={Search}
                        title={t('servers.noMatches')}
                        description={t('servers.noMatchesHint')}
                        action={
                            <Button size="sm" onClick={() => setFilter((f) => ({ ...DEFAULT_SERVER_FILTER, sort: f.sort }))}>
                                {t('servers.clearFilters')}
                            </Button>
                        }
                    />
                </Card>
            ) : (
                <ul className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-3" aria-label={t('servers.listLabel')}>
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
        <div className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-3" aria-label={t('common.loading')}>
            {Array.from({ length: 6 }, (_, i) => (
                <Skeleton key={i} className="h-[230px] rounded-xl" />
            ))}
        </div>
    );
}

function SwitchToPalworld({ palworldClient }: { palworldClient: ManagedGame | null }) {
    const t = useT();
    const setActive = useSetActiveGame();
    if (!palworldClient) return null;
    return (
        <Button variant="primary" onClick={() => setActive.mutate({ gameId: palworldClient.id })} loading={setActive.isPending}>
            {t('servers.switchToPalworld')}
        </Button>
    );
}

function NotAvailable({ game, palworldClient }: { game: ManagedGame; palworldClient: ManagedGame | null }) {
    const t = useT();
    return (
        <Page>
            <PageHeader title={t('servers.title')} description={t('servers.description')} />
            <Card>
                <EmptyState
                    icon={Server}
                    title={t('servers.unavailable.title')}
                    description={t('servers.unavailable.body', { game: game.name })}
                    action={
                        <>
                            <SwitchToPalworld palworldClient={palworldClient} />
                            <Button asChild>
                                <Link to="/play">{t('servers.backToPlay')}</Link>
                            </Button>
                        </>
                    }
                />
            </Card>
        </Page>
    );
}

function DedicatedServer({ game, palworldClient }: { game: ManagedGame; palworldClient: ManagedGame | null }) {
    const t = useT();
    return (
        <Page>
            <PageHeader title={t('servers.title')} description={t('servers.description')} />
            <Card>
                <EmptyState
                    media={<GameArt gameKey={game.gameKey} name={game.name} className="mb-1 h-20 w-36 rounded-lg border border-line" />}
                    title={t('servers.dedicated.title')}
                    description={t('servers.dedicated.body')}
                    action={
                        <>
                            <Button asChild variant={palworldClient ? 'secondary' : 'primary'}>
                                <Link to="/play">
                                    <Play className="size-4" aria-hidden />
                                    {t('servers.dedicated.start')}
                                </Link>
                            </Button>
                            <SwitchToPalworld palworldClient={palworldClient} />
                        </>
                    }
                />
            </Card>
        </Page>
    );
}

