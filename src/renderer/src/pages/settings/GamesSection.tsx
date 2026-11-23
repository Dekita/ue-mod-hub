import { useState } from 'react';
import type { ReactNode } from 'react';
import type { ManagedGame } from '@shared/types';
import { Badge, BlockButton, Dialog, EmptyState, ErrorState, Facts, FrameBox, Inset, Rule, Skeleton, confirm, toast } from '@/components/ui';
import type { FactPart } from '@/components/ui';
import { DetectedGames } from '@/components/game/DetectedGames';
import { GameArt } from '@/components/game/GameArt';
import { gamePlatformLabel, needsModloader } from '@/components/game/labels';
import { useCommandMutation, useGames, useSetActiveGame, useSettings, useUiStore } from '@/data';
import { cn } from '@/lib/cn';
import { useT } from '@/i18n';
import type { TFunction } from '@/i18n';
import { SettingsPanel } from './GeneralSections';
import { Ue4ssSettingsDialog } from './Ue4ssSettingsDialog';

/**
 * "Managed Games", in the spirit of the original app's game cards: a grid of framed key art with
 * the platform flag, name, mod/UE4SS facts and install folder, plus a "Manage New Game" card.
 * A card opens the game's dialog (folder, UE4SS install/options, set active, unmanage).
 */
export function GamesSection() {
    const t = useT();
    const games = useGames();
    const [showDetect, setShowDetect] = useState(false);
    const [openId, setOpenId] = useState<string | null>(null);
    const pick = useCommandMutation('games.pickAndAdd', { successToast: (game) => (game ? t('settings.games.added', { name: game.name }) : null) });
    const list = games.data ?? [];
    const open = list.find((g) => g.id === openId) ?? null;

    return (
        <SettingsPanel
            id="managed-games-title"
            title={t('settings.games.title')}
            description={t('settings.games.description')}
            actions={
                <div className="flex shrink-0 flex-wrap gap-3">
                    <BlockButton
                        size="sm"
                        title={showDetect ? t('settings.games.hideDetect') : t('settings.games.detect')}
                        onClick={() => setShowDetect((v) => !v)}
                        aria-expanded={showDetect}
                        aria-controls="detected-games"
                    />
                    <BlockButton size="sm" variant="primary" title={t('settings.games.addFolder')} onClick={() => pick.mutate()} loading={pick.isPending} />
                </div>
            }
            className="gap-4"
        >
            {showDetect ? (
                <div id="detected-games" className="flex animate-fade-in flex-col gap-2.5 border-t-3 border-edge pt-3.5">
                    <h3 className="text-base font-extrabold text-heading">{t('settings.games.detected')}</h3>
                    <DetectedGames hideManaged />
                </div>
            ) : null}

            {games.isLoading ? (
                <GameGrid>
                    {[0, 1, 2].map((i) => (
                        <li key={i} className="umh-card flex flex-col gap-2 overflow-hidden p-1.5 pb-3" aria-hidden>
                            <Skeleton className="aspect-video rounded-md" />
                            <Skeleton className="mx-1.5 h-4 w-3/5 rounded" />
                            <Skeleton className="mx-1.5 h-3 w-4/5 rounded" />
                        </li>
                    ))}
                </GameGrid>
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
                <GameGrid aria-labelledby="managed-games-title">
                    {list.map((game) => (
                        <GameCard key={game.id} game={game} onOpen={() => setOpenId(game.id)} />
                    ))}
                    <AddGameCard onAdd={() => (showDetect ? pick.mutate() : setShowDetect(true))} />
                </GameGrid>
            )}

            {open ? <GameDialog key={open.id} game={open} onClose={() => setOpenId(null)} /> : null}
        </SettingsPanel>
    );
}

function GameGrid({ children, ...rest }: { children: ReactNode; 'aria-labelledby'?: string }) {
    return (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,232px),1fr))] gap-[18px]" {...rest}>
            {children}
        </ul>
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

/** Flags on the art, like the original card's platform badge. */
function ArtFlags({ game, isActive }: { game: ManagedGame; isActive: boolean }) {
    const t = useT();
    return (
        <>
            <span className="absolute top-1.5 left-1.5 flex max-w-[calc(100%-12px)] flex-wrap gap-1">
                <Badge variant="flag" tone="info">
                    {gamePlatformLabel(game, t)}
                </Badge>
                {game.custom ? <Badge variant="flag">{t('settings.games.custom')}</Badge> : null}
            </span>
            {isActive ? (
                <Badge variant="flag" tone="primary" className="absolute top-1.5 right-1.5">
                    {t('settings.games.activeFlag')}
                </Badge>
            ) : null}
            {!game.valid ? (
                <Badge variant="flag" tone="warning" className="absolute bottom-1.5 left-1.5">
                    {t('settings.games.folderMissingFlag')}
                </Badge>
            ) : null}
        </>
    );
}

function GameCard({ game, onOpen }: { game: ManagedGame; onOpen: () => void }) {
    const t = useT();
    const isActive = useSettings().data?.activeGameId === game.id;
    const facts: FactPart[] = game.valid
        ? [t('settings.games.mods', { count: game.installedModCount }), loaderFact(game, t)].filter((p): p is FactPart => p !== null)
        : [{ em: t('settings.games.invalidTitle') }];

    return (
        <li
            className={cn(
                'umh-card group relative flex min-w-0 flex-col overflow-hidden transition-[filter] duration-150 hover:brightness-110',
                'has-[[data-open]:focus-visible]:outline-3 has-[[data-open]:focus-visible]:outline-offset-3 has-[[data-open]:focus-visible]:outline-acc-text',
                isActive && 'border-acc-hi',
            )}
        >
            <div className="relative mx-1.5 mt-1.5 aspect-video shrink-0 overflow-hidden rounded-md border-3 border-edge2">
                <GameArt gameKey={game.gameKey} name={game.name} muted={!game.valid} className="size-full" />
                <ArtFlags game={game} isActive={isActive} />
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5 px-3 pt-2.5 pb-3">
                <h3 className="min-w-0 text-[1rem] leading-snug font-extrabold text-heading">
                    <button
                        type="button"
                        data-open
                        onClick={onOpen}
                        aria-label={t('settings.games.open', { name: game.name })}
                        className="block w-full truncate text-left after:absolute after:inset-0 after:content-[''] focus-visible:outline-none"
                    >
                        {game.name}
                    </button>
                </h3>
                <Facts parts={facts} className="truncate text-xs" />
                <p className={cn('selectable relative mt-1 truncate font-mono text-xs', game.valid ? 'text-muted' : 'text-warning-ink line-through')} title={game.path}>
                    {game.path}
                </p>
            </div>
        </li>
    );
}

/** The original's "Manage New Game" card: same footprint, a big plus where the art goes. */
function AddGameCard({ onAdd }: { onAdd: () => void }) {
    const t = useT();
    return (
        <li className="relative flex min-w-0">
            <button
                type="button"
                onClick={onAdd}
                className="group flex w-full min-w-0 flex-col overflow-hidden rounded-[10px] border-3 border-dashed border-edge bg-[color-mix(in_oklab,var(--c-card)_55%,transparent)] text-left transition-[background-color,border-color] duration-150 hover:border-muted hover:bg-card"
            >
                <span className="mx-1.5 mt-1.5 grid aspect-video place-items-center rounded-md bg-inset text-muted transition-colors duration-150 group-hover:text-heading">
                    <svg viewBox="0 0 24 24" className="size-12" fill="none" stroke="currentColor" strokeWidth={3.2} strokeLinecap="round" aria-hidden>
                        <path d="M12 4.5v15M4.5 12h15" />
                    </svg>
                </span>
                <span className="flex flex-col gap-0.5 px-3 pt-2.5 pb-3">
                    <span className="text-[1rem] leading-snug font-extrabold text-acc-text">{t('settings.games.addCard')}</span>
                    <span className="text-xs text-muted">{t('settings.games.addCardHint')}</span>
                </span>
            </button>
        </li>
    );
}

/** The original's game configuration modal: folder, UE4SS install/options, set active, unmanage. */
function GameDialog({ game, onClose }: { game: ManagedGame; onClose: () => void }) {
    const t = useT();
    const isActive = useSettings().data?.activeGameId === game.id;
    const setActive = useSetActiveGame();
    const reveal = useCommandMutation('app.reveal');
    const remove = useCommandMutation('games.remove', {
        successToast: t('settings.games.removed', { name: game.name }),
        onSuccess: onClose,
    });
    const install = useCommandMutation('modloader.install', {
        onSuccess: () =>
            toast.info(t('settings.modloader.installStarted'), {
                action: { label: t('activity.open'), onClick: () => useUiStore.getState().setActivityOpen(true) },
            }),
    });
    const uninstall = useCommandMutation('modloader.uninstall', { successToast: t('settings.modloader.uninstalled') });
    const [configOpen, setConfigOpen] = useState(false);
    const { modloader } = game;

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

    const facts: FactPart[] = [
        gamePlatformLabel(game, t),
        game.valid ? t('settings.games.mods', { count: game.installedModCount }) : { em: t('settings.games.invalidTitle') },
        isActive ? { em: t('settings.games.active') } : null,
    ];

    return (
        <>
            <Dialog
                open
                onOpenChange={(next) => (next ? undefined : onClose())}
                size="md"
                title={game.name}
                description={<Facts parts={facts} />}
                media={
                    <FrameBox className="relative aspect-[16/6]">
                        <GameArt gameKey={game.gameKey} name={game.name} muted={!game.valid} className="size-full" />
                    </FrameBox>
                }
                bodyClassName="flex flex-col gap-4"
                footerClassName="justify-between"
                footer={
                    <>
                        <BlockButton size="sm" variant="danger" title={t('settings.games.unmanage')} subtitle={t('settings.games.unmanageSub')} onClick={() => void onRemove()} loading={remove.isPending} />
                        <div className="flex flex-wrap gap-3">
                            {!isActive ? (
                                <BlockButton
                                    size="sm"
                                    variant="primary"
                                    title={t('settings.games.setActive')}
                                    subtitle={t('settings.games.setActiveSub')}
                                    onClick={() => setActive.mutate({ gameId: game.id })}
                                    loading={setActive.isPending}
                                />
                            ) : null}
                            <BlockButton size="sm" title={t('common.done')} onClick={onClose} className="min-w-28 self-stretch" />
                        </div>
                    </>
                }
            >
                <section className="flex flex-col gap-1.5" aria-labelledby="game-folder-title">
                    <h3 id="game-folder-title" className="text-base font-bold text-heading">
                        {t('settings.games.dialogFolder')}
                    </h3>
                    <div className="flex flex-wrap items-center gap-3">
                        <Inset
                            className={cn('selectable min-w-0 flex-1 basis-[260px] truncate px-3.5 py-2.5 font-mono text-[0.8125rem]', !game.valid && 'text-warning-ink line-through')}
                            title={game.path}
                        >
                            {game.path}
                        </Inset>
                        <BlockButton size="sm" title={t('common.openFolder')} disabled={!game.valid} onClick={() => reveal.mutate({ target: { kind: 'game', gameId: game.id } })} />
                    </div>
                    {!game.valid ? (
                        <p role="alert" className="text-sm text-warning-ink">
                            {t('settings.games.invalidBody')}
                        </p>
                    ) : null}
                </section>

                <Rule />

                <section className="flex flex-col gap-2.5" aria-labelledby="game-loader-title">
                    <div>
                        <h3 id="game-loader-title" className="text-base font-bold text-heading">
                            {t('settings.games.loaderTitle')}
                        </h3>
                        {modloader.state === 'unsupported' ? (
                            <p className="text-sm text-muted">{t('settings.games.loaderNone')}</p>
                        ) : (
                            <Facts
                                className="text-sm"
                                parts={[
                                    t(`settings.modloader.states.${modloader.state}`),
                                    modloader.installedVersion ? t('settings.modloader.version', { version: modloader.installedVersion }) : null,
                                    modloader.channel ? t(`settings.modloader.channel.${modloader.channel}`) : null,
                                    modloader.state === 'notInstalled' ? (modloader.required ? { em: t('settings.modloader.requiredHint') } : t('settings.modloader.optionalHint')) : null,
                                ]}
                            />
                        )}
                        {modloader.external ? <p className="mt-1 text-sm text-muted">{t('settings.games.loaderExternalHint')}</p> : null}
                    </div>
                    {modloader.state === 'notInstalled' ? (
                        <BlockButton
                            size="sm"
                            variant={modloader.required ? 'primary' : 'default'}
                            title={t('settings.modloader.install')}
                            subtitle={modloader.required ? t('settings.games.installLoaderSub') : t('settings.games.installLoaderOptionalSub')}
                            disabled={!game.valid}
                            onClick={() => install.mutate({ gameId: game.id })}
                            loading={install.isPending}
                        />
                    ) : modloader.state === 'installed' ? (
                        <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3">
                            <BlockButton size="sm" title={t('settings.modloader.configure')} subtitle={t('settings.games.loaderSettingsSub')} disabled={!game.valid} onClick={() => setConfigOpen(true)} />
                            <BlockButton
                                size="sm"
                                title={t('settings.modloader.openFolder')}
                                subtitle={t('settings.games.loaderFolderSub')}
                                disabled={!game.valid}
                                onClick={() => reveal.mutate({ target: { kind: 'ue4ss', gameId: game.id } })}
                            />
                            <BlockButton
                                size="sm"
                                title={t('settings.modloader.uninstallFull')}
                                subtitle={t('settings.games.uninstallLoaderSub')}
                                disabled={modloader.external || !game.valid}
                                loading={uninstall.isPending}
                                onClick={() => void onUninstall()}
                            />
                        </div>
                    ) : null}
                </section>
            </Dialog>
            {configOpen ? <Ue4ssSettingsDialog game={game} open={configOpen} onOpenChange={setConfigOpen} /> : null}
        </>
    );
}
