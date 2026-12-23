/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/settings/GamesSection.tsx
* 
* Renders the Managed Games settings grid of game cards plus the card for adding a new game.
* 
*/
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { ManagedGame } from '@shared/types';
import { Badge, BlockButton, Dialog, EmptyState, ErrorState, Facts, FrameBox, Inset, Rule, Skeleton, confirm } from '@/components/ui';
import type { FactPart } from '@/components/ui';
import { DetectedGames } from '@/components/game/DetectedGames';
import { GameArt } from '@/components/game/GameArt';
import { gameDisplayName, gamePlatformLabel } from '@/components/game/labels';
import { loaderSummary } from '@/components/game/modloaders';
import { ModloaderList } from '@/components/modloaders/ModloaderPanel';
import { useCommandMutation, useGameCatalog, useGames, useSetActiveGame, useSettings } from '@/data';
import { GameConfigEditor } from '@/components/game/configs/GameConfigEditor';
import { cn } from '@/lib/cn';
import { useI18n } from '@/i18n';
import { SettingsPanel } from './GeneralSections';

/**
 * "Managed Games", in the spirit of the original app's game cards: a grid of framed key art with
 * the platform flag, name, mod/loader facts and install folder, plus a "Manage New Game" card (the
 * one way to add a game here: it opens the detected list, then picks a folder).
 * A card opens the game's dialog (folder, mod loaders, set active, unmanage).
 */
export function GamesSection() {
    const { t } = useI18n();
    const games = useGames();
    const [showDetect, setShowDetect] = useState(false);
    const [openId, setOpenId] = useState<string | null>(null);
    const pick = useCommandMutation('games.pickAndAdd', { successToast: (game) => (game ? t('settings.games.added', { name: gameDisplayName(game, t) }) : null) });
    const list = games.data ?? [];
    const open = list.find((g) => g.id === openId) ?? null;

    return (
        <SettingsPanel
            id="managed-games-title"
            title={t('settings.games.title')}
            description={t('settings.games.description')}
            actions={
                <BlockButton
                    size="sm"
                    tooltip={t('tips.settings.detect')}
                    title={showDetect ? t('settings.games.hideDetect') : t('settings.games.detect')}
                    onClick={() => setShowDetect((v) => !v)}
                    aria-expanded={showDetect}
                    aria-controls="detected-games"
                />
            }
            className="gap-4"
        >
            {showDetect ? (
                <div id="detected-games" className="flex animate-fade-in flex-col gap-2.5 border-t-3 border-edge pt-3.5">
                    <h3 className="umh-h3 text-heading">{t('settings.games.detected')}</h3>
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
                        action={<BlockButton size="sm" variant="primary" tooltip={t('tips.settings.detect')} title={t('settings.games.detect')} onClick={() => setShowDetect(true)} />}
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

/** Flags on the art, like the original card's platform badge. */
function ArtFlags({ game, isActive }: { game: ManagedGame; isActive: boolean }) {
    const { t } = useI18n();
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
    const { t } = useI18n();
    const isActive = useSettings().data?.activeGameId === game.id;
    const facts: FactPart[] = game.valid
        ? [t('settings.games.mods', { count: game.installedModCount }), ...loaderSummary(game, t)]
        : [{ em: t('settings.games.invalidTitle') }];

    return (
        <li
            className={cn(
                'umh-card group relative flex min-w-0 flex-col overflow-hidden transition-[filter] duration-150 hover:brightness-110',
                'has-[[data-open]:focus-visible]:outline-3 has-[[data-open]:focus-visible]:outline-offset-3 has-[[data-open]:focus-visible]:outline-acc-text',
                isActive && 'border-acc-hi',
            )}
        >
            <div className="umh-card-art aspect-video">
                <GameArt gameKey={game.gameKey} name={game.name} muted={!game.valid} className="size-full" />
                <ArtFlags game={game} isActive={isActive} />
            </div>
            <div className="umh-card-body">
                <h3 className="umh-h3 min-w-0 text-heading">
                    <button
                        type="button"
                        data-open
                        onClick={onOpen}
                        aria-label={t('settings.games.open', { name: gameDisplayName(game, t) })}
                        className="block w-full truncate text-left after:absolute after:inset-0 after:content-[''] focus-visible:outline-none"
                    >
                        {gameDisplayName(game, t)}
                    </button>
                </h3>
                <Facts parts={facts} size="sm" className="truncate" />
                <p className={cn('selectable relative mt-1 truncate font-mono text-xs', game.valid ? 'text-muted' : 'text-warning-ink line-through')} title={game.path}>
                    {game.path}
                </p>
            </div>
        </li>
    );
}

/** The original's "Manage New Game" card: same footprint, a big plus where the art goes. */
function AddGameCard({ onAdd }: { onAdd: () => void }) {
    const { t } = useI18n();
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

/** The original's game configuration modal: folder, mod loaders, set active, unmanage. */
function GameDialog({ game, onClose }: { game: ManagedGame; onClose: () => void }) {
    const { t } = useI18n();
    const isActive = useSettings().data?.activeGameId === game.id;
    const setActive = useSetActiveGame();
    const reveal = useCommandMutation('app.reveal');
    const [editing, setEditing] = useState(false);
    const hasConfig = (useGameCatalog().data ?? []).some((def) => def.key === game.gameKey);
    const remove = useCommandMutation('games.remove', {
        successToast: t('settings.games.removed', { name: gameDisplayName(game, t) }),
        onSuccess: onClose,
    });
    const onRemove = async () => {
        const ok = await confirm({
            title: t('settings.games.removeTitle', { name: gameDisplayName(game, t) }),
            description: t('settings.games.removeBody', { name: gameDisplayName(game, t) }),
            confirmLabel: t('settings.games.remove'),
            tone: 'danger',
        });
        if (ok) remove.mutate({ gameId: game.id });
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
                title={gameDisplayName(game, t)}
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
                        <BlockButton size="md" variant="danger" tooltip={t('tips.settings.unmanage')} title={t('settings.games.unmanage')} subtitle={t('settings.games.unmanageSub')} onClick={() => void onRemove()} loading={remove.isPending} />
                        <div className="flex flex-wrap gap-3">
                            {!isActive ? (
                                <BlockButton
                                    size="md"
                                    variant="primary"
                                    tooltip={t('tips.settings.setActive')} title={t('settings.games.setActive')}
                                    subtitle={t('settings.games.setActiveSub')}
                                    onClick={() => setActive.mutate({ gameId: game.id })}
                                    loading={setActive.isPending}
                                />
                            ) : null}
                            <BlockButton size="md" title={t('common.done')} onClick={onClose} />
                        </div>
                    </>
                }
            >
                <section className="flex flex-col gap-1.5" aria-labelledby="game-folder-title">
                    <h3 id="game-folder-title" className="umh-h3 text-heading">
                        {t('settings.games.dialogFolder')}
                    </h3>
                    <div className="flex flex-wrap items-center gap-3">
                        <Inset
                            className={cn('selectable min-w-0 flex-1 basis-[260px] truncate px-3.5 py-2.5 font-mono text-[0.8125rem]', !game.valid && 'text-warning-ink line-through')}
                            title={game.path}
                        >
                            {game.path}
                        </Inset>
                        <BlockButton size="sm" tooltip={t('tips.settings.openFolder')} title={t('common.openFolder')} disabled={!game.valid} onClick={() => reveal.mutate({ target: { kind: 'game', gameId: game.id } })} />
                        {hasConfig ? <BlockButton size="sm" tooltip={t('tips.configs.edit')} title={t('settings.games.editConfig')} onClick={() => setEditing(true)} /> : null}
                    </div>
                    {!game.valid ? (
                        <p role="alert" className="text-sm text-warning-ink">
                            {t('settings.games.invalidBody')}
                        </p>
                    ) : null}
                </section>

                <Rule />

                <section className="flex flex-col gap-2.5" aria-labelledby="game-loader-title">
                    <h3 id="game-loader-title" className="umh-h3 text-heading">
                        {t('settings.games.loaderTitle')}
                    </h3>
                    {game.modloaders.length === 0 ? <p className="text-sm text-muted">{t('settings.games.loaderNone')}</p> : <ModloaderList game={game} heading="h4" />}
                </section>
            </Dialog>
            {editing ? <GameConfigEditor target={{ kind: 'edit', key: game.gameKey }} onClose={() => setEditing(false)} /> : null}
        </>
    );
}
