import { useEffect } from 'react';
import { BlockButton, BlockLink, Heading, Panel, Skeleton } from '@/components/ui';
import { Page } from '@/components/shell/Page';
import { ModloadersPanel } from '@/components/play/ModloaderPanel';
import { PlayActions, PlayHero } from '@/components/play/PlayHero';
import { useLaunch } from '@/components/play/useLaunch';
import { GameSelectBar } from '@/components/game/GameSelectBar';
import { gamePlatformLabel } from '@/components/game/labels';
import { skipToken, useActiveGame, useCommandQuery, useNexusState, useSetActiveGame } from '@/data';
import { useT } from '@/i18n';
import type { ManagedGame } from '@shared/types';

/** Update checks hit the Nexus API; keep a result for a while instead of re-checking on every visit. */
const UPDATE_CHECK_STALE_MS = 15 * 60_000;

/** Home screen: the active game's panel with the big launch block, the three quick blocks and the mod loaders. */
export function PlayPage() {
    const { game, games, isLoading } = useActiveGame();

    if (isLoading) return <PlaySkeleton />;
    if (!games.length) return <NoGames />;
    if (!game) return <ChooseGame games={games} />;
    return <GameHome game={game} />;
}

function GameHome({ game }: { game: ManagedGame }) {
    const nexus = useNexusState();
    const hasKey = nexus.data?.hasKey ?? false;
    const canCheckUpdates = hasKey && game.valid && !!game.nexusSlug && game.installedModCount > 0;
    const updates = useCommandQuery('mods.checkUpdates', canCheckUpdates ? { gameId: game.id } : skipToken, {
        staleTime: UPDATE_CHECK_STALE_MS,
        gcTime: UPDATE_CHECK_STALE_MS,
        retry: false,
    });
    const updateCount = canCheckUpdates && updates.isSuccess ? updates.data.length : null;
    const launch = useLaunch(game);

    // Switching games keeps the route, so start the new game's page at the top.
    useEffect(() => {
        document.getElementById('main-scroll')?.scrollTo({ top: 0 });
    }, [game.id]);

    return (
        <Page>
            <GameSelectBar />
            <PlayHero game={game} updateCount={updateCount} launch={launch} />
            <PlayActions game={game} launch={launch} />
            <ModloadersPanel game={game} />
        </Page>
    );
}

function NoGames() {
    const t = useT();
    return (
        <Page>
            <Panel padding="md" className="flex flex-col items-center gap-5 text-center">
                <div className="max-w-xl">
                    <Heading>{t('play.empty.title')}</Heading>
                    <p className="mt-3 text-base leading-relaxed">{t('play.empty.body')}</p>
                </div>
                <div className="grid w-full max-w-xl grid-cols-1 gap-[22px] sm:grid-cols-2">
                    <BlockLink to="/welcome" variant="accent" title={t('play.empty.setup')} subtitle={t('play.empty.setupSub')} />
                    <BlockLink to="/settings/games" title={t('play.empty.manual')} subtitle={t('play.empty.manualSub')} />
                </div>
            </Panel>
        </Page>
    );
}

function ChooseGame({ games }: { games: ManagedGame[] }) {
    const t = useT();
    const setActive = useSetActiveGame();
    return (
        <Page>
            <GameSelectBar />
            <Panel padding="md" className="flex flex-col gap-5">
                <div>
                    <Heading>{t('play.choose.title')}</Heading>
                    <p className="mt-2 text-base">{t('play.choose.body')}</p>
                </div>
                <div className="grid grid-cols-1 gap-[22px] sm:grid-cols-2 lg:grid-cols-3">
                    {games.map((g) => (
                        <BlockButton
                            key={g.id}
                            title={g.name}
                            subtitle={gamePlatformLabel(g, t)}
                            loading={setActive.isPending && setActive.variables?.gameId === g.id}
                            disabled={setActive.isPending}
                            onClick={() => setActive.mutate({ gameId: g.id })}
                        />
                    ))}
                </div>
            </Panel>
        </Page>
    );
}

function PlaySkeleton() {
    const t = useT();
    return (
        <Page>
            <span className="sr-only">{t('common.loading')}</span>
            <Skeleton className="h-[62px] rounded-[10px]" />
            <Skeleton className="h-[440px] rounded-[10px]" />
            <div className="grid grid-cols-3 gap-[22px]">
                <Skeleton className="h-[72px]" />
                <Skeleton className="h-[72px]" />
                <Skeleton className="h-[72px]" />
            </div>
        </Page>
    );
}
