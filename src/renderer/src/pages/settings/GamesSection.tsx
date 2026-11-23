import { useState } from 'react';
import { AlertTriangle, Cog, Download, FolderOpen, MoreHorizontal, Plus, Search, SlidersHorizontal, Star, Trash2 } from 'lucide-react';
import type { ManagedGame } from '@shared/types';
import {
    Badge,
    Button,
    Card,
    CardBody,
    CardHeader,
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
    EmptyState,
    ErrorState,
    IconButton,
    Skeleton,
    confirm,
    toast,
} from '@/components/ui';
import { DetectedGames } from '@/components/game/DetectedGames';
import { GameArt } from '@/components/game/GameArt';
import { gamePlatformLabel } from '@/components/game/labels';
import { useCommandMutation, useGames, useSetActiveGame, useSettings, useUiStore } from '@/data';
import { cn } from '@/lib/cn';
import { useT } from '@/i18n';
import { Ue4ssSettingsDialog } from './Ue4ssSettingsDialog';

export function GamesSection() {
    const t = useT();
    const games = useGames();
    const [showDetect, setShowDetect] = useState(false);
    const pick = useCommandMutation('games.pickAndAdd', { successToast: (game) => (game ? t('settings.games.added', { name: game.name }) : null) });
    const list = games.data ?? [];

    return (
        <div className="flex flex-col gap-4">
            <div className="flex items-end gap-3">
                <div className="min-w-0 flex-1">
                    <h2 className="text-base font-semibold">{t('settings.games.title')}</h2>
                    <p className="mt-0.5 text-sm text-fg-muted">{t('settings.games.description')}</p>
                </div>
                <Button icon={Search} onClick={() => setShowDetect((v) => !v)} aria-expanded={showDetect} aria-controls="detected-games">
                    {t('settings.games.detect')}
                </Button>
                <Button variant="primary" icon={Plus} onClick={() => pick.mutate()} loading={pick.isPending}>
                    {t('settings.games.addFolder')}
                </Button>
            </div>

            {showDetect ? (
                <Card id="detected-games" className="animate-fade-in">
                    <CardHeader title={t('settings.games.detected')} />
                    <CardBody>
                        <DetectedGames hideManaged />
                    </CardBody>
                </Card>
            ) : null}

            {games.isLoading ? (
                <div className="flex flex-col gap-3">
                    <Skeleton className="h-36 rounded-xl" />
                    <Skeleton className="h-36 rounded-xl" />
                </div>
            ) : games.isError ? (
                <ErrorState error={games.error} onRetry={() => void games.refetch()} />
            ) : list.length === 0 ? (
                <Card>
                    <EmptyState
                        icon={Plus}
                        title={t('settings.games.empty')}
                        description={t('settings.games.emptyHint')}
                        action={
                            <Button variant="primary" icon={Search} onClick={() => setShowDetect(true)}>
                                {t('settings.games.detect')}
                            </Button>
                        }
                    />
                </Card>
            ) : (
                <ul className="flex flex-col gap-3">
                    {list.map((game) => (
                        <GameRow key={game.id} game={game} />
                    ))}
                </ul>
            )}
        </div>
    );
}

function GameRow({ game }: { game: ManagedGame }) {
    const t = useT();
    const activeId = useSettings().data?.activeGameId;
    const isActive = activeId === game.id;
    const setActive = useSetActiveGame();
    const reveal = useCommandMutation('app.reveal');
    const remove = useCommandMutation('games.remove', { successToast: t('settings.games.removed', { name: game.name }) });

    const onRemove = async () => {
        const ok = await confirm({
            title: t('settings.games.removeTitle', { name: game.name }),
            description: t('settings.games.removeBody', { name: game.name }),
            confirmLabel: t('settings.games.remove'),
            tone: 'danger',
        });
        if (ok) remove.mutate({ gameId: game.id });
    };

    return (
        <li>
            <Card className={cn('overflow-hidden', isActive && 'border-primary/50')}>
                <div className="flex gap-4 p-4">
                    <div className="relative h-[74px] w-[132px] shrink-0 overflow-hidden rounded-lg border border-line">
                        <GameArt gameKey={game.gameKey} name={game.name} muted={!game.valid} className="size-full" />
                    </div>
                    <div className="min-w-0 flex-1">
                        <div className="flex items-start gap-2">
                            <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                    <h3 className="truncate text-base font-semibold">{game.name}</h3>
                                    {isActive ? (
                                        <Badge tone="primary" icon={Star}>
                                            {t('common.active')}
                                        </Badge>
                                    ) : null}
                                    {game.custom ? <Badge>{t('settings.games.custom')}</Badge> : null}
                                </div>
                                <p className="mt-0.5 text-xs text-fg-muted">
                                    {gamePlatformLabel(game, t)} · {t('settings.games.mods', { count: game.installedModCount, enabled: game.enabledModCount })}
                                </p>
                            </div>
                            {!isActive ? (
                                <Button size="sm" onClick={() => setActive.mutate({ gameId: game.id })} loading={setActive.isPending}>
                                    {t('settings.games.makeActive')}
                                </Button>
                            ) : null}
                            <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                    <IconButton icon={MoreHorizontal} label={t('common.moreActions')} size="sm" />
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                    <DropdownMenuItem icon={FolderOpen} disabled={!game.valid} onSelect={() => reveal.mutate({ target: { kind: 'game', gameId: game.id } })}>
                                        {t('common.openFolder')}
                                    </DropdownMenuItem>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem icon={Trash2} tone="danger" onSelect={() => void onRemove()}>
                                        {t('settings.games.remove')}
                                    </DropdownMenuItem>
                                </DropdownMenuContent>
                            </DropdownMenu>
                        </div>
                        <div className="mt-2 flex items-center gap-2 text-xs">
                            <span className="shrink-0 text-fg-subtle">{t('settings.games.path')}</span>
                            <span className={cn('selectable truncate font-mono text-2xs', game.valid ? 'text-fg-muted' : 'text-warning-ink line-through decoration-warning/50')} title={game.path}>
                                {game.path}
                            </span>
                        </div>
                    </div>
                </div>
                {!game.valid ? (
                    <div role="alert" className="flex items-start gap-3 border-t border-warning/30 bg-warning/10 px-4 py-2.5">
                        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-ink" aria-hidden />
                        <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium text-warning-ink">{t('settings.games.invalidTitle')}</p>
                            <p className="text-xs text-fg-muted">{t('settings.games.invalidBody')}</p>
                        </div>
                        <Button size="sm" variant="danger" icon={Trash2} onClick={() => void onRemove()} loading={remove.isPending}>
                            {t('settings.games.remove')}
                        </Button>
                    </div>
                ) : (
                    <ModloaderRow game={game} />
                )}
            </Card>
        </li>
    );
}

function ModloaderRow({ game }: { game: ManagedGame }) {
    const t = useT();
    const [configOpen, setConfigOpen] = useState(false);
    const { modloader } = game;
    const install = useCommandMutation('modloader.install', {
        onSuccess: () =>
            toast.info(t('settings.modloader.installStarted'), {
                action: { label: t('activity.open'), onClick: () => useUiStore.getState().setActivityOpen(true) },
            }),
    });
    const uninstall = useCommandMutation('modloader.uninstall', { successToast: t('settings.modloader.uninstalled') });
    const reveal = useCommandMutation('app.reveal');

    if (modloader.state === 'unsupported') return null;
    const installed = modloader.state === 'installed';

    const onUninstall = async () => {
        const ok = await confirm({
            title: t('settings.modloader.uninstallTitle', { name: game.name }),
            description: t('settings.modloader.uninstallBody'),
            confirmLabel: t('settings.modloader.uninstall'),
            tone: 'danger',
        });
        if (ok) uninstall.mutate({ gameId: game.id });
    };

    return (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line bg-surface-0/40 px-4 py-2.5">
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <Cog className="size-4 shrink-0 text-fg-subtle" aria-hidden />
                <span className="shrink-0 text-sm font-medium whitespace-nowrap">{t('settings.modloader.name')}</span>
                <Badge tone={installed ? 'success' : modloader.required ? 'warning' : 'neutral'} dot>
                    {t(`settings.modloader.states.${modloader.state}`)}
                </Badge>
                {installed && modloader.installedVersion ? <span className="text-xs text-fg-muted">{t('settings.modloader.version', { version: modloader.installedVersion })}</span> : null}
                {modloader.channel && modloader.channel !== 'stable' ? <Badge>{t(`settings.modloader.channel.${modloader.channel}`)}</Badge> : null}
                {modloader.external ? <span className="text-xs text-fg-muted">· {t('settings.modloader.external')}</span> : null}
                {!installed ? <span className="truncate text-xs text-fg-muted">{modloader.required ? t('settings.modloader.requiredHint') : t('settings.modloader.optionalHint')}</span> : null}
            </div>
            <div className="flex items-center gap-1.5">
                {installed ? (
                    <>
                        <Button size="sm" icon={SlidersHorizontal} onClick={() => setConfigOpen(true)}>
                            {t('settings.modloader.configure')}
                        </Button>
                        <IconButton icon={FolderOpen} size="sm" label={t('common.openFolder')} onClick={() => reveal.mutate({ target: { kind: 'ue4ss', gameId: game.id } })} />
                        <Button size="sm" variant="ghost" onClick={() => void onUninstall()} loading={uninstall.isPending} disabled={modloader.external}>
                            {t('settings.modloader.uninstall')}
                        </Button>
                    </>
                ) : (
                    <Button size="sm" variant={modloader.required ? 'primary' : 'secondary'} icon={Download} onClick={() => install.mutate({ gameId: game.id })} loading={install.isPending}>
                        {t('settings.modloader.install')}
                    </Button>
                )}
            </div>
            {configOpen ? <Ue4ssSettingsDialog game={game} open={configOpen} onOpenChange={setConfigOpen} /> : null}
        </div>
    );
}
