import { useState } from 'react';
import type { ManagedGame } from '@shared/types';
import {
    BlockButton,
    Caret,
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
    EmptyState,
    ErrorState,
    Facts,
    Panel,
    Rule,
    Skeleton,
    confirm,
    toast,
} from '@/components/ui';
import type { FactPart } from '@/components/ui';
import { DetectedGames } from '@/components/game/DetectedGames';
import { GameArt } from '@/components/game/GameArt';
import { gamePlatformLabel, needsModloader } from '@/components/game/labels';
import { useCommandMutation, useGames, useSetActiveGame, useSettings, useUiStore } from '@/data';
import { cn } from '@/lib/cn';
import { useT } from '@/i18n';
import type { TFunction } from '@/i18n';
import { Ue4ssSettingsDialog } from './Ue4ssSettingsDialog';

/** "Managed Games" panel: one row per game, Find Games / Add Game in the header. */
export function GamesSection() {
    const t = useT();
    const games = useGames();
    const [showDetect, setShowDetect] = useState(false);
    const pick = useCommandMutation('games.pickAndAdd', { successToast: (game) => (game ? t('settings.games.added', { name: game.name }) : null) });
    const list = games.data ?? [];

    return (
        <Panel asChild className="flex flex-col gap-3.5 px-5 py-[18px]">
            <section aria-labelledby="managed-games-title">
                <div className="flex flex-wrap items-center gap-3.5">
                    <h2 id="managed-games-title" className="umh-h2 min-w-0 flex-1">
                        {t('settings.games.title')}
                    </h2>
                    <BlockButton
                        size="sm"
                        title={showDetect ? t('settings.games.hideDetect') : t('settings.games.detect')}
                        onClick={() => setShowDetect((v) => !v)}
                        aria-expanded={showDetect}
                        aria-controls="detected-games"
                    />
                    <BlockButton size="sm" variant="primary" title={t('settings.games.addFolder')} onClick={() => pick.mutate()} loading={pick.isPending} />
                </div>
                <p className="-mt-2 text-sm text-muted">{t('settings.games.description')}</p>

                {showDetect ? (
                    <div id="detected-games" className="flex animate-fade-in flex-col gap-2.5 border-t-3 border-edge pt-3.5">
                        <h3 className="text-base font-extrabold text-heading">{t('settings.games.detected')}</h3>
                        <DetectedGames hideManaged />
                    </div>
                ) : null}

                {games.isLoading ? (
                    <div className="flex flex-col gap-3.5">
                        <Skeleton className="h-[60px]" />
                        <Skeleton className="h-[60px]" />
                    </div>
                ) : games.isError ? (
                    <ErrorState size="sm" error={games.error} onRetry={() => void games.refetch()} />
                ) : list.length === 0 ? (
                    <>
                        <Rule />
                        <EmptyState
                            size="sm"
                            title={t('settings.games.empty')}
                            description={t('settings.games.emptyHint')}
                            action={<BlockButton size="sm" variant="primary" title={t('settings.games.detect')} onClick={() => setShowDetect(true)} />}
                        />
                    </>
                ) : (
                    <ul className="flex flex-col gap-3.5">
                        {list.map((game) => (
                            <GameRow key={game.id} game={game} />
                        ))}
                    </ul>
                )}
            </section>
        </Panel>
    );
}

function loaderFact(game: ManagedGame, t: TFunction): FactPart | null {
    const { modloader } = game;
    if (modloader.state === 'unsupported') return null;
    if (modloader.state === 'installed') {
        if (modloader.external) return t('settings.games.loaderExternal');
        return modloader.installedVersion ? t('settings.games.loader', { version: modloader.installedVersion }) : t('settings.games.loaderInstalled');
    }
    return needsModloader(game) ? { em: t('settings.games.loaderNeeded') } : t('settings.games.loaderMissing');
}

function GameRow({ game }: { game: ManagedGame }) {
    const t = useT();
    const activeId = useSettings().data?.activeGameId;
    const isActive = activeId === game.id;
    const setActive = useSetActiveGame();
    const reveal = useCommandMutation('app.reveal');
    const remove = useCommandMutation('games.remove', { successToast: t('settings.games.removed', { name: game.name }) });
    const [configOpen, setConfigOpen] = useState(false);
    const { modloader } = game;
    const install = useCommandMutation('modloader.install', {
        onSuccess: () =>
            toast.info(t('settings.modloader.installStarted'), {
                action: { label: t('activity.open'), onClick: () => useUiStore.getState().setActivityOpen(true) },
            }),
    });
    const uninstall = useCommandMutation('modloader.uninstall', { successToast: t('settings.modloader.uninstalled') });

    const onRemove = async () => {
        const ok = await confirm({
            title: t('settings.games.removeTitle', { name: game.name }),
            description: t('settings.games.removeBody', { name: game.name }),
            confirmLabel: t('settings.games.remove'),
            tone: 'danger',
        });
        if (ok) remove.mutate({ gameId: game.id });
    };

    const onUninstall = async () => {
        const ok = await confirm({
            title: t('settings.modloader.uninstallTitle', { name: game.name }),
            description: t('settings.modloader.uninstallBody'),
            confirmLabel: t('settings.modloader.uninstall'),
            tone: 'danger',
        });
        if (ok) uninstall.mutate({ gameId: game.id });
    };

    const installed = modloader.state === 'installed';
    const facts: FactPart[] = game.valid
        ? [gamePlatformLabel(game, t), t('settings.games.mods', { count: game.installedModCount }), loaderFact(game, t)].filter((p): p is FactPart => p !== null)
        : [gamePlatformLabel(game, t), { em: t('settings.games.invalidTitle') }];

    return (
        <li className="flex items-center gap-3.5 border-t-3 border-edge pt-3.5">
            <GameArt gameKey={game.gameKey} name={game.name} muted={!game.valid} className="h-[54px] w-[96px] shrink-0 rounded-[4px] border-2 border-edge" />
            <div className="min-w-0 flex-1">
                <h3 className="truncate text-[1.0625rem] font-extrabold text-heading">
                    {game.name}
                    {isActive ? <span className="text-sm font-bold text-acc-text"> · {t('settings.games.active')}</span> : null}
                    {game.custom ? <span className="text-sm font-normal text-muted"> · {t('settings.games.custom')}</span> : null}
                </h3>
                <p
                    className={cn('selectable truncate font-mono text-[0.8125rem]', game.valid ? 'text-muted' : 'text-warning-ink line-through')}
                    title={game.path}
                >
                    {game.path}
                </p>
                <Facts parts={facts} className="text-sm" />
                {!game.valid ? (
                    <p role="alert" className="sr-only">
                        {t('settings.games.invalidBody')}
                    </p>
                ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-2.5">
                {!game.valid ? (
                    <BlockButton size="sm" variant="danger" title={t('settings.games.remove')} onClick={() => void onRemove()} loading={remove.isPending} />
                ) : modloader.state === 'notInstalled' ? (
                    <BlockButton
                        size="sm"
                        variant={modloader.required ? 'primary' : 'default'}
                        title={t('settings.modloader.install')}
                        onClick={() => install.mutate({ gameId: game.id })}
                        loading={install.isPending}
                    />
                ) : null}
                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <BlockButton size="sm" className="umh-blk-row" title={t('settings.games.manage')} aria-label={`${t('settings.games.manage')} ${game.name}`}>
                            <Caret />
                        </BlockButton>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                        {!isActive ? (
                            <DropdownMenuItem disabled={setActive.isPending} onSelect={() => setActive.mutate({ gameId: game.id })}>
                                {t('settings.games.makeActive')}
                            </DropdownMenuItem>
                        ) : null}
                        <DropdownMenuItem disabled={!game.valid} onSelect={() => reveal.mutate({ target: { kind: 'game', gameId: game.id } })}>
                            {t('common.openFolder')}
                        </DropdownMenuItem>
                        {installed && game.valid ? (
                            <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem onSelect={() => setConfigOpen(true)}>{t('settings.modloader.configure')}</DropdownMenuItem>
                                <DropdownMenuItem onSelect={() => reveal.mutate({ target: { kind: 'ue4ss', gameId: game.id } })}>
                                    {t('settings.modloader.openFolder')}
                                </DropdownMenuItem>
                                <DropdownMenuItem disabled={modloader.external || uninstall.isPending} onSelect={() => void onUninstall()}>
                                    {t('settings.modloader.uninstallFull')}
                                </DropdownMenuItem>
                            </>
                        ) : null}
                        <DropdownMenuSeparator />
                        <DropdownMenuItem tone="danger" onSelect={() => void onRemove()}>
                            {t('settings.games.remove')}
                        </DropdownMenuItem>
                    </DropdownMenuContent>
                </DropdownMenu>
            </div>
            {configOpen ? <Ue4ssSettingsDialog game={game} open={configOpen} onOpenChange={setConfigOpen} /> : null}
        </li>
    );
}
