import { Check, FolderOpen, Plus, RefreshCw, SearchX } from 'lucide-react';
import { Button, EmptyState, ErrorState, Skeleton } from '@/components/ui';
import { useCommandMutation, useCommandQuery } from '@/data';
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
            <div className="flex items-center gap-2">
                <p className="flex-1 text-sm text-fg-muted" aria-live="polite">
                    {detect.isFetching ? t('onboarding.games.scanning') : detect.data ? t('onboarding.games.found', { count: list.length }) : null}
                </p>
                <Button size="sm" variant="ghost" icon={RefreshCw} onClick={() => void detect.refetch()} disabled={detect.isFetching}>
                    {t('onboarding.games.rescan')}
                </Button>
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
                <EmptyState size="sm" icon={SearchX} title={hideManaged ? t('settings.games.detectedNone') : t('onboarding.games.noneFound')} />
            ) : (
                <ul className="flex flex-col gap-2">
                    {list.map((g) => {
                        const adding = add.isPending && add.variables?.path === g.path;
                        return (
                            <li key={`${g.gameKey}:${g.path}`} className="flex items-center gap-3 rounded-lg border border-line bg-surface-2 p-2 pr-3">
                                <GameArt gameKey={g.gameKey} name={g.name} className="h-11 w-20 shrink-0 rounded-md" />
                                <div className="min-w-0 flex-1">
                                    <div className="truncate text-sm font-medium">{g.name}</div>
                                    <div className="truncate text-xs text-fg-muted" title={g.path}>
                                        {gamePlatformLabel(g, t)} · <span className="selectable">{g.path}</span>
                                    </div>
                                </div>
                                {g.alreadyManaged ? (
                                    <span className="inline-flex items-center gap-1 text-xs font-medium text-success-ink">
                                        <Check className="size-3.5" aria-hidden />
                                        {t('onboarding.games.managed')}
                                    </span>
                                ) : (
                                    <Button size="sm" variant="primary" icon={Plus} loading={adding} disabled={add.isPending && !adding} onClick={() => add.mutate({ path: g.path })}>
                                        {t('onboarding.games.add')}
                                    </Button>
                                )}
                            </li>
                        );
                    })}
                </ul>
            )}
            <div className="flex items-center gap-3 rounded-lg border border-dashed border-line-strong p-3">
                <FolderOpen className="size-5 shrink-0 text-fg-subtle" aria-hidden />
                <p className="min-w-0 flex-1 text-xs text-fg-muted">{t('onboarding.games.addFolderHint')}</p>
                <Button size="sm" onClick={() => pick.mutate()} loading={pick.isPending}>
                    {t('onboarding.games.addFolder')}
                </Button>
            </div>
        </div>
    );
}
