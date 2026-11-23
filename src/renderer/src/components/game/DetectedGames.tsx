import { Badge, BlockButton, ErrorState, Facts, Skeleton } from '@/components/ui';
import { useCommandMutation, useCommandQuery } from '@/data';
import { cn } from '@/lib/cn';
import { useT } from '@/i18n';
import { GameArt } from './GameArt';
import { gamePlatformLabel } from './labels';

/** Games found in store libraries with one-click add, plus "pick a folder". */
export function DetectedGames({ hideManaged = false }: { hideManaged?: boolean }) {
    const t = useT();
    const detect = useCommandQuery('games.detect');
    const add = useCommandMutation('games.add', { successToast: (game) => t('settings.games.added', { name: game.name }) });
    const pick = useCommandMutation('games.pickAndAdd', { successToast: (game) => (game ? t('settings.games.added', { name: game.name }) : null) });

    const list = (detect.data ?? []).filter((g) => !hideManaged || !g.alreadyManaged);

    return (
        <div className="flex flex-col gap-3">
            <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1" aria-live="polite">
                    <Facts parts={[detect.isFetching ? t('onboarding.games.scanning') : detect.data ? t('onboarding.games.found', { count: list.length }) : null]} />
                </div>
                <BlockButton size="xs" title={t('onboarding.games.rescan')} onClick={() => void detect.refetch()} disabled={detect.isFetching} />
            </div>
            {detect.isLoading ? (
                <div className="flex flex-col gap-2">
                    {[0, 1, 2].map((i) => (
                        <Skeleton key={i} className="h-14 rounded-lg" />
                    ))}
                </div>
            ) : detect.isError ? (
                <ErrorState size="sm" error={detect.error} onRetry={() => void detect.refetch()} />
            ) : list.length === 0 ? (
                <p className="umh-inset px-4 py-3 text-sm text-muted">{hideManaged ? t('settings.games.detectedNone') : t('onboarding.games.noneFound')}</p>
            ) : (
                <ul className="flex flex-col">
                    {list.map((g, i) => {
                        const adding = add.isPending && add.variables?.path === g.path;
                        return (
                            <li key={`${g.gameKey}:${g.path}`} className={cn('flex items-center gap-3.5 py-2.5', i > 0 && 'border-t-3 border-edge')}>
                                <GameArt gameKey={g.gameKey} name={g.name} className="h-[45px] w-20 shrink-0 rounded-[4px] border-2 border-edge2" />
                                <div className="min-w-0 flex-1">
                                    <div className="truncate font-bold text-heading">
                                        {g.name} <span className="text-sm font-normal text-muted">· {gamePlatformLabel(g, t)}</span>
                                    </div>
                                    <div className="selectable truncate font-mono text-xs text-muted" title={g.path}>
                                        {g.path}
                                    </div>
                                </div>
                                {g.alreadyManaged ? (
                                    <Badge variant="flag" tone="success">
                                        {t('onboarding.games.managed')}
                                    </Badge>
                                ) : (
                                    <BlockButton size="xs" variant="primary" title={t('onboarding.games.add')} loading={adding} disabled={add.isPending && !adding} onClick={() => add.mutate({ path: g.path })} />
                                )}
                            </li>
                        );
                    })}
                </ul>
            )}
            <div className="umh-inset flex flex-wrap items-center gap-3 px-4 py-3">
                <p className="min-w-0 flex-1 basis-[220px] text-sm text-muted">{t('onboarding.games.addFolderHint')}</p>
                <BlockButton size="xs" title={t('onboarding.games.addFolder')} onClick={() => pick.mutate()} loading={pick.isPending} />
            </div>
        </div>
    );
}
