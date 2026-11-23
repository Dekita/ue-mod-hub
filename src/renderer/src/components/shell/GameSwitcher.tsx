import { AlertTriangle, Check, ChevronsUpDown, Plus, Settings2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, Skeleton } from '@/components/ui';
import { GameArt } from '@/components/game/GameArt';
import { gamePlatformLabel, needsModloader } from '@/components/game/labels';
import { useActiveGame, useSetActiveGame } from '@/data';
import { cn } from '@/lib/cn';
import { useT } from '@/i18n';

/** Active game card at the top of the sidebar; opens a menu to switch or add games. */
export function GameSwitcher() {
    const t = useT();
    const navigate = useNavigate();
    const { game, games, isLoading } = useActiveGame();
    const setActive = useSetActiveGame();

    if (isLoading) return <Skeleton className="h-[150px] rounded-xl" />;

    if (!game) {
        return (
            <button
                type="button"
                onClick={() => navigate(games.length ? '/settings/games' : '/welcome')}
                className="flex h-[150px] w-full flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-line-strong bg-surface-1/60 text-center transition-colors hover:border-primary-ink hover:bg-surface-2"
            >
                <Plus className="size-5 text-primary-ink" aria-hidden />
                <span className="text-sm font-medium">{games.length ? t('gameSwitcher.choose') : t('gameSwitcher.noGames')}</span>
                <span className="text-2xs text-fg-muted">{t('gameSwitcher.noGamesHint')}</span>
            </button>
        );
    }

    const warn = !game.valid ? t('gameSwitcher.invalid') : needsModloader(game) ? t('gameSwitcher.loaderMissing') : null;

    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <button
                    type="button"
                    aria-label={`${t('gameSwitcher.switchTo')}: ${game.name}`}
                    className="group block w-full overflow-hidden rounded-xl border border-line bg-surface-2 text-left shadow-md transition-[border-color,box-shadow] hover:border-line-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus data-[state=open]:border-primary-ink"
                >
                    <div className="aspect-[16/7] overflow-hidden">
                        <GameArt gameKey={game.gameKey} name={game.name} muted={!game.valid} className="size-full transition-transform duration-500 group-hover:scale-[1.04]" />
                    </div>
                    <div className="flex flex-col px-2.5 py-2">
                        <div className="flex items-center gap-1">
                            <div className="min-w-0 flex-1 truncate text-sm font-semibold text-fg">{game.name}</div>
                            <ChevronsUpDown className="size-4 shrink-0 text-fg-subtle" aria-hidden />
                        </div>
                        <div className="flex items-center gap-1.5 text-2xs text-fg-muted">
                            {warn ? (
                                <span className="inline-flex items-center gap-1 font-medium text-warning-ink">
                                    <AlertTriangle className="size-3" aria-hidden />
                                    {warn}
                                </span>
                            ) : (
                                <span className="truncate">
                                    {gamePlatformLabel(game, t)} · {t('gameSwitcher.mods', { count: game.installedModCount, enabled: game.enabledModCount })}
                                </span>
                            )}
                        </div>
                    </div>
                </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="w-[260px]" align="start">
                <DropdownMenuLabel>{t('gameSwitcher.switchTo')}</DropdownMenuLabel>
                {games.map((g) => (
                    <DropdownMenuItem
                        key={g.id}
                        onSelect={() => (g.id === game.id ? undefined : setActive.mutate({ gameId: g.id }))}
                        className="py-1.5"
                    >
                        <span className="flex items-center gap-2.5">
                            <GameArt gameKey={g.gameKey} name={g.name} muted={!g.valid} className="h-8 w-14 shrink-0 rounded" />
                            <span className="min-w-0">
                                <span className="block truncate text-sm">{g.name}</span>
                                <span className={cn('block truncate text-2xs', g.valid ? 'text-fg-subtle' : 'text-warning-ink')}>
                                    {g.valid ? gamePlatformLabel(g, t) : t('gameSwitcher.invalid')}
                                </span>
                            </span>
                            {g.id === game.id ? <Check className="ml-auto size-4 shrink-0 text-primary-ink" aria-label={t('common.active')} /> : null}
                        </span>
                    </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem icon={Plus} onSelect={() => navigate('/settings/games')}>
                    {t('gameSwitcher.addGame')}
                </DropdownMenuItem>
                <DropdownMenuItem icon={Settings2} onSelect={() => navigate('/settings/games')}>
                    {t('gameSwitcher.manageGames')}
                </DropdownMenuItem>
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
