/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/play/PlayPage.tsx
* 
* Renders the home screen with the active game's launch block, quick blocks and mod loader controls.
* 
*/
import { useEffect, useMemo } from 'react';
import { BlockButton, BlockLink, Heading, Panel, Skeleton } from '@/components/ui';
import { Page } from '@/components/shell/Page';
import { ModloadersPanel } from '@/components/modloaders/ModloaderPanel';
import { PlayActions, PlayHero } from '@/components/play/PlayHero';
import { useLaunch } from '@/components/play/useLaunch';
import { GameSelectBar } from '@/components/game/GameSelectBar';
import { gameDisplayName, gamePlatformLabel } from '@/components/game/labels';
import { UPDATE_CHECK_STALE_MS, skipToken, useActiveGame, useCommandQuery, useNexusState, useSetActiveGame, useSettings } from '@/data';
import { useI18n } from '@/i18n';
import type { ManagedGame } from '@shared/types';
import { mainScrollRoot } from '@/components/shell/main-scroll';
import { matchUpdates } from '@/pages/mods/installed-logic';

/** Home screen: the active game's panel with the big launch block, the quick blocks and the mod loaders. */
export function PlayPage() {
    const { game, games, isLoading } = useActiveGame();

    if (isLoading) return <PlaySkeleton />;
    if (!games.length) return <NoGames />;
    if (!game) return <ChooseGame games={games} />;
    return <GameHome game={game} />;
}

/**
 * How many of the game's installed mods have an update out, or null when that is not known. Checks
 * on its own only with "check for updates when the app starts" on (App Options, off by default);
 * otherwise it shows the answer of a check the user ran (Mods → Check for Updates), never its own.
 */
export function useUpdateCount(game: ManagedGame): number | null {
    const nexus = useNexusState();
    const hasKey = nexus.data?.hasKey ?? false;
    const canCheckUpdates = hasKey && game.valid && !!game.nexusSlug && game.installedModCount > 0;
    const autoCheck = useSettings().data?.updates.checkGames ?? false;
    const updates = useCommandQuery('mods.checkUpdates', canCheckUpdates ? { gameId: game.id } : skipToken, {
        enabled: autoCheck,
        // Kept for as long as it counts as fresh (the stale time is the command's own, in data/keys).
        gcTime: UPDATE_CHECK_STALE_MS,
        retry: false,
    });
    // A kept answer can be older than what is installed now: count only the updates that still apply.
    const checked = canCheckUpdates && updates.isSuccess ? updates.data : undefined;
    const mods = useCommandQuery('mods.list', checked?.length ? { gameId: game.id } : skipToken).data;
    return useMemo(() => {
        if (!checked) return null;
        if (checked.length === 0) return 0;
        return mods ? matchUpdates(mods, checked).size : null;
    }, [checked, mods]);
}

function GameHome({ game }: { game: ManagedGame }) {
    const updateCount = useUpdateCount(game);
    const launch = useLaunch(game);

    // Switching games keeps the route, so start the new game's page at the top.
    useEffect(() => {
        mainScrollRoot()?.scrollTo({ top: 0 });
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
    const { t } = useI18n();
    return (
        <Page>
            <Panel padding="md" className="flex flex-col items-center gap-5 text-center">
                <div className="max-w-xl">
                    <Heading>{t('play.empty.title')}</Heading>
                    <p className="mt-3 text-base leading-relaxed">{t('play.empty.body')}</p>
                </div>
                <div className="grid w-full max-w-xl grid-cols-1 gap-[22px] sm:grid-cols-2">
                    <BlockLink to="/welcome" variant="accent" tooltip={t('tips.play.setup')} title={t('play.empty.setup')} subtitle={t('play.empty.setupSub')} />
                    <BlockLink to="/settings/games" tooltip={t('tips.play.manual')} title={t('play.empty.manual')} subtitle={t('play.empty.manualSub')} />
                </div>
            </Panel>
        </Page>
    );
}

function ChooseGame({ games }: { games: ManagedGame[] }) {
    const { t } = useI18n();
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
                            tooltip={t('tips.play.pickGame', { game: gameDisplayName(g, t) })}
                            title={gameDisplayName(g, t)}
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
    const { t } = useI18n();
    return (
        <Page>
            <span className="sr-only">{t('common.loading')}</span>
            <Skeleton className="h-[62px] rounded-[10px]" />
            <Skeleton className="h-[440px] rounded-[10px]" />
            <div className="grid grid-cols-2 gap-[22px]">
                <Skeleton className="h-[72px]" />
                <Skeleton className="h-[72px]" />
            </div>
        </Page>
    );
}
