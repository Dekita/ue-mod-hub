import { useEffect } from 'react';
import { FolderPlus, Gamepad2, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button, Card, EmptyState, Skeleton } from '@/components/ui';
import { Page } from '@/components/shell/Page';
import { ModloaderPanel } from '@/components/play/ModloaderPanel';
import { ModsSummary } from '@/components/play/ModsSummary';
import { OtherGames } from '@/components/play/OtherGames';
import { PlayHero } from '@/components/play/PlayHero';
import { RecentActivity, recentJobs } from '@/components/play/RecentActivity';
import { GameSelectBar } from '@/components/game/GameSelectBar';
import { needsModloader } from '@/components/game/labels';
import { skipToken, useActiveGame, useCommandQuery, useJobs, useNexusState } from '@/data';
import { cn } from '@/lib/cn';
import { useT } from '@/i18n';
import type { ManagedGame } from '@shared/types';

/** Update checks hit the Nexus API; keep a result for a while instead of re-checking on every visit. */
const UPDATE_CHECK_STALE_MS = 15 * 60_000;

/** Home screen: the active game with its launch buttons, mod loader and mods at a glance. */
export function PlayPage() {
    const { game, games, isLoading } = useActiveGame();

    if (isLoading) return <PlaySkeleton />;
    if (!games.length) return <NoGames />;
    if (!game) return <ChooseGame games={games} />;
    return <GameHome game={game} others={games.filter((g) => g.id !== game.id)} />;
}

function GameHome({ game, others }: { game: ManagedGame; others: ManagedGame[] }) {
    const nexus = useNexusState();
    const hasKey = nexus.data?.hasKey ?? false;
    const canCheckUpdates = hasKey && game.valid && !!game.nexusSlug && game.installedModCount > 0;
    const updates = useCommandQuery('mods.checkUpdates', canCheckUpdates ? { gameId: game.id } : skipToken, {
        staleTime: UPDATE_CHECK_STALE_MS,
        gcTime: UPDATE_CHECK_STALE_MS,
        retry: false,
    });
    const updateCount = canCheckUpdates && updates.isSuccess ? updates.data.length : null;
    const jobs = useJobs();
    const hasSide = game.modloader.state !== 'unsupported' || recentJobs(jobs.data ?? [], game.id).length > 0;

    // Switching games keeps the route, so start the new game's page at the top.
    useEffect(() => {
        document.getElementById('main-scroll')?.scrollTo({ top: 0 });
    }, [game.id]);

    return (
        <Page className="flex flex-col gap-5">
            <GameSelectBar />
            <PlayHero game={game} updateCount={updateCount} />
            <div className={cn('grid items-start gap-5', hasSide && 'lg:grid-cols-[minmax(0,1fr)_340px]')}>
                <ModsSummary game={game} updates={canCheckUpdates ? updates : null} hasNexusKey={hasKey} />
                {hasSide ? (
                    // When UE4SS is missing but needed, it is the next thing to do: show it first on narrow windows.
                    <div className={cn('flex flex-col gap-5', needsModloader(game) && 'order-first lg:order-none')}>
                        <ModloaderPanel game={game} />
                        <RecentActivity gameId={game.id} />
                    </div>
                ) : null}
            </div>
            {others.length ? <OtherGames games={others} /> : null}
        </Page>
    );
}

function NoGames() {
    const t = useT();
    return (
        <Page>
            <Card className="mt-6 overflow-hidden">
                <EmptyState
                    icon={Gamepad2}
                    title={t('play.empty.title')}
                    description={t('play.empty.body')}
                    action={
                        <>
                            <Button asChild variant="primary">
                                <Link to="/welcome">
                                    <Sparkles className="size-4" aria-hidden />
                                    {t('play.empty.setup')}
                                </Link>
                            </Button>
                            <Button asChild>
                                <Link to="/settings/games">
                                    <FolderPlus className="size-4" aria-hidden />
                                    {t('play.empty.manual')}
                                </Link>
                            </Button>
                        </>
                    }
                />
            </Card>
        </Page>
    );
}

function ChooseGame({ games }: { games: ManagedGame[] }) {
    const t = useT();
    return (
        <Page className="flex flex-col gap-4">
            <GameSelectBar />
            <header>
                <h1 className="text-2xl font-semibold tracking-tight text-fg">{t('play.choose.title')}</h1>
                <p className="mt-1 text-sm text-fg-muted">{t('play.choose.body')}</p>
            </header>
            <OtherGames games={games} title={t('play.choose.list')} />
        </Page>
    );
}

function PlaySkeleton() {
    const t = useT();
    return (
        <Page className="flex flex-col gap-5">
            <span className="sr-only">{t('common.loading')}</span>
            <Skeleton className="h-[300px] rounded-xl" />
            <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
                <Skeleton className="h-56 rounded-xl" />
                <Skeleton className="h-56 rounded-xl" />
            </div>
        </Page>
    );
}
