/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/game/DetectedGames.tsx
* 
* Lists games detected on the machine with a compact or full layout and optional hiding of managed
* ones.
* 
*/
import { Badge, BlockButton, ErrorState, Facts, FrameBox, Skeleton } from '@/components/ui';
import { useCommandMutation, useCommandQuery } from '@/data';
import { cn } from '@/lib/cn';
import { useI18n } from '@/i18n';
import { GameArt } from './GameArt';
import { gameDisplayName, gamePlatformLabel } from './labels';

/**
 * Games found in store libraries with one-click add, plus "pick a folder". `compact` is the
 * Settings list; `onboarding` is the roomier first-run step (bigger art, how many found were added).
 */
export function DetectedGames({ hideManaged = false, variant = 'compact' }: { hideManaged?: boolean; variant?: 'compact' | 'onboarding' }) {
    const { t } = useI18n();
    const big = variant === 'onboarding';
    const detect = useCommandQuery('games.detect');
    const add = useCommandMutation('games.add', { successToast: (game) => t('settings.games.added', { name: gameDisplayName(game, t) }) });
    const pick = useCommandMutation('games.pickAndAdd', { successToast: (game) => (game ? t('settings.games.added', { name: gameDisplayName(game, t) }) : null) });

    const list = (detect.data ?? []).filter((g) => !hideManaged || !g.alreadyManaged);
    // "6 games found · 4 added": both count installs (a dedicated server is its own entry), and
    // the second only counts the found ones, so it can never exceed the first.
    const addedCount = list.filter((g) => g.alreadyManaged).length;

    return (
        <div className={cn('flex flex-col', big ? 'gap-4' : 'gap-3')}>
            <div className={cn('flex items-center', big ? 'gap-4' : 'gap-3')}>
                <div className="min-w-0 flex-1" aria-live="polite">
                    <Facts
                        parts={[
                            detect.isFetching ? t('onboarding.games.scanning') : detect.data ? t('onboarding.games.found', { count: list.length }) : null,
                            big && addedCount ? { em: t('onboarding.games.yourGames', { count: addedCount }) } : null,
                        ]}
                    />
                </div>
                <BlockButton size="xs" tooltip={t('tips.settings.rescan')} title={t('onboarding.games.rescan')} onClick={() => void detect.refetch()} disabled={detect.isFetching} />
            </div>
            {detect.isLoading ? (
                <div className={cn('flex flex-col', big ? 'gap-3' : 'gap-2')}>
                    {[0, 1, 2].map((i) => (
                        <Skeleton key={i} className={big ? 'h-[60px]' : 'h-14 rounded-lg'} />
                    ))}
                </div>
            ) : detect.isError ? (
                <ErrorState size="sm" error={detect.error} onRetry={() => void detect.refetch()} />
            ) : list.length === 0 ? (
                <p className={cn('umh-inset text-muted', big ? 'px-5 py-4' : 'px-4 py-3 text-sm')}>
                    {hideManaged ? t('settings.games.detectedNone') : t('onboarding.games.noneFound')}
                </p>
            ) : (
                <ul className="flex flex-col">
                    {list.map((g, i) => {
                        const adding = add.isPending && add.variables?.path === g.path;
                        return (
                            <li key={`${g.gameKey}:${g.path}`} className={cn('flex items-center', big ? 'gap-4 py-3' : 'gap-3.5 py-2.5', i > 0 && 'border-t-3 border-edge')}>
                                {big ? (
                                    <FrameBox className="aspect-video w-24 shrink-0">
                                        <GameArt gameKey={g.gameKey} name={g.name} className="size-full" />
                                    </FrameBox>
                                ) : (
                                    <GameArt gameKey={g.gameKey} name={g.name} className="h-[45px] w-20 shrink-0 rounded-[4px] border-2 border-edge2" />
                                )}
                                <div className="min-w-0 flex-1">
                                    <div className={cn('truncate text-heading', big ? 'text-[1rem] font-extrabold' : 'font-bold')}>
                                        {gameDisplayName(g, t)} <span className="text-sm font-normal text-muted">· {gamePlatformLabel(g, t)}</span>
                                    </div>
                                    <div className={cn('selectable truncate font-mono text-muted', big ? 'text-[13px]' : 'text-xs')} title={g.path}>
                                        {g.path}
                                    </div>
                                </div>
                                {g.alreadyManaged ? (
                                    <Badge variant="flag" tone="success" size={big ? 'md' : undefined}>
                                        {big ? t('onboarding.games.added') : t('onboarding.games.managed')}
                                    </Badge>
                                ) : (
                                    <BlockButton
                                        size="xs"
                                        variant="primary"
                                        tooltip={t('tips.settings.addGame')}
                                        title={big ? t('onboarding.games.addGame') : t('onboarding.games.add')}
                                        loading={adding}
                                        disabled={add.isPending && !adding}
                                        onClick={() => add.mutate({ path: g.path })}
                                    />
                                )}
                            </li>
                        );
                    })}
                </ul>
            )}
            <div className={cn('umh-inset flex flex-wrap items-center px-4 py-3', big ? 'gap-x-5 gap-y-3' : 'gap-3')}>
                {big ? (
                    <>
                        <p className="min-w-[220px] flex-1 text-sm text-muted">
                            <strong className="font-bold text-text">{t('onboarding.games.cantSee')}</strong> {t('onboarding.games.addFolderHint')}
                        </p>
                        <BlockButton size="md" tooltip={t('tips.settings.pickFolder')} title={t('onboarding.games.pickTitle')} subtitle={t('onboarding.games.pickSub')} onClick={() => pick.mutate()} loading={pick.isPending} />
                    </>
                ) : (
                    <>
                        <p className="min-w-0 flex-1 basis-[220px] text-sm text-muted">{t('onboarding.games.addFolderHint')}</p>
                        <BlockButton size="xs" tooltip={t('tips.settings.pickFolder')} title={t('onboarding.games.addFolder')} onClick={() => pick.mutate()} loading={pick.isPending} />
                    </>
                )}
            </div>
        </div>
    );
}
