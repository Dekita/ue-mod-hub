import { AlertTriangle, Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { ManagedGame } from '@shared/types';
import { Badge, Button, Spinner } from '@/components/ui';
import { GameArt } from '@/components/game/GameArt';
import { gamePlatformLabel, needsModloader } from '@/components/game/labels';
import { useSetActiveGame } from '@/data';
import { cn } from '@/lib/cn';
import { useT } from '@/i18n';

export interface OtherGamesProps {
    games: ManagedGame[];
    /** Heading text; defaults to "Your other games". */
    title?: string;
    /** Show the "add a game" tile. */
    showAdd?: boolean;
}

/** Quick switcher cards for the managed games that are not active. */
export function OtherGames({ games, title, showAdd = true }: OtherGamesProps) {
    const t = useT();
    const setActive = useSetActiveGame();
    if (!games.length && !showAdd) return null;
    const pendingId = setActive.isPending ? setActive.variables?.gameId : null;

    return (
        <section aria-labelledby="other-games-title">
            <h2 id="other-games-title" className="mb-2 text-2xs font-semibold tracking-wider text-fg-subtle uppercase">
                {title ?? t('play.others.title')}
            </h2>
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-3">
                {games.map((game) => (
                    <li key={game.id}>
                        <button
                            type="button"
                            onClick={() => setActive.mutate({ gameId: game.id })}
                            disabled={!!pendingId}
                            aria-label={t('play.others.switch', { name: game.name })}
                            className={cn(
                                'group flex w-full flex-col overflow-hidden rounded-xl border border-line bg-surface-1 text-left transition-colors',
                                'hover:border-line-strong hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
                                'disabled:cursor-wait',
                            )}
                        >
                            <div className="relative aspect-[16/7] w-full overflow-hidden bg-surface-2">
                                <GameArt
                                    gameKey={game.gameKey}
                                    name={game.name}
                                    muted={!game.valid}
                                    className="absolute inset-0 size-full transition-transform duration-300 group-hover:scale-[1.03] motion-reduce:transition-none"
                                />
                                {pendingId === game.id ? (
                                    <div className="absolute inset-0 flex items-center justify-center bg-black/40">
                                        <Spinner size="md" className="text-white" />
                                    </div>
                                ) : null}
                            </div>
                            <div className="flex min-w-0 flex-col gap-1 px-3 py-2">
                                <span className="truncate text-sm font-semibold text-fg">{game.name}</span>
                                <span className="flex flex-wrap items-center gap-1.5 text-2xs text-fg-muted">
                                    <span>{gamePlatformLabel(game, t)}</span>
                                    <span aria-hidden>·</span>
                                    <span>{t('gameSwitcher.mods', { count: game.installedModCount, enabled: game.enabledModCount })}</span>
                                    {!game.valid ? (
                                        <Badge tone="warning" icon={AlertTriangle}>
                                            {t('gameSwitcher.invalid')}
                                        </Badge>
                                    ) : needsModloader(game) ? (
                                        <Badge tone="warning">{t('gameSwitcher.loaderMissing')}</Badge>
                                    ) : null}
                                </span>
                            </div>
                        </button>
                    </li>
                ))}
                {showAdd ? (
                    <li>
                        <Button asChild variant="outline" className="h-full min-h-[120px] w-full flex-col rounded-xl border-dashed text-fg-muted">
                            <Link to="/settings/games">
                                <Plus className="size-5" aria-hidden />
                                {t('play.others.add')}
                            </Link>
                        </Button>
                    </li>
                ) : null}
            </ul>
        </section>
    );
}
