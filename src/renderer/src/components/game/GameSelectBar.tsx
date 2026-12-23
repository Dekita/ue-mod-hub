/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/game/GameSelectBar.tsx
* 
* Renders the bar and menu for choosing the active managed game with a key-art thumbnail.
* 
*/
import { useState } from 'react';
import { DropdownMenu as Menu } from 'radix-ui';
import { useNavigate } from 'react-router-dom';
import { Bar, Caret, Skeleton, fieldClasses } from '@/components/ui';
import { menuContentClasses, menuItemClasses } from '@/components/ui/DropdownMenu';
import { useActiveGame, useSetActiveGame } from '@/data';
import { cn } from '@/lib/cn';
import { useI18n } from '@/i18n';
import { GameArt } from './GameArt';
import { gameDisplayName, gamePlatformLabel } from './labels';

/** The little framed key-art thumbnail used in the bar and its menu. */
function Thumb({ gameKey, name, muted }: { gameKey: string | null; name: string; muted?: boolean }) {
    return <GameArt gameKey={gameKey} name={name} muted={muted} className="h-[30px] w-[54px] shrink-0 rounded-[4px] border-2 border-edge [container-type:size]" />;
}

/**
 * "Select Active Game": the tinted bar with an inset field showing the active game (art, name,
 * platform, caret). Opens a menu of the managed games plus "Add a game…". This is the only game
 * switcher in the app; screens that need one render this.
 */
export function GameSelectBar({ className }: { className?: string }) {
    const { t } = useI18n();
    const navigate = useNavigate();
    const { game, games, isLoading } = useActiveGame();
    const setActive = useSetActiveGame();
    const [open, setOpen] = useState(false);

    return (
        <Bar className={cn('max-[800px]:gap-3', className)}>
            <span id="game-select-label" className="shrink-0 whitespace-nowrap max-[720px]:sr-only">
                {t('gameSwitcher.selectActive')}
            </span>
            {isLoading ? (
                <Skeleton className="h-12 flex-1" />
            ) : (
                <Menu.Root open={open} onOpenChange={setOpen}>
                    <Menu.Trigger
                        aria-labelledby="game-select-label game-select-value"
                        className={cn(fieldClasses, 'flex h-auto flex-1 cursor-pointer items-center gap-2.5 py-[7px] pr-3 pl-2.5 text-left font-normal data-[state=open]:border-acc-text')}
                    >
                        {game ? <Thumb gameKey={game.gameKey} name={game.name} muted={!game.valid} /> : null}
                        <span id="game-select-value" className={cn('min-w-0 flex-1 truncate', !game && 'text-muted')}>
                            {game ? gameDisplayName(game, t) : games.length ? t('gameSwitcher.choose') : t('gameSwitcher.noGamesField')}
                        </span>
                        {game ? (
                            <span className={cn('shrink-0 text-sm', game.valid ? 'text-muted' : 'font-bold text-warning-ink')}>
                                {game.valid ? gamePlatformLabel(game, t) : t('gameSwitcher.invalid')}
                            </span>
                        ) : null}
                        <Caret open={open} className="text-muted" />
                    </Menu.Trigger>
                    <Menu.Portal>
                        <Menu.Content
                            align="end"
                            sideOffset={8}
                            collisionPadding={8}
                            className={cn(menuContentClasses, 'max-h-[min(440px,var(--radix-dropdown-menu-content-available-height))] w-[var(--radix-dropdown-menu-trigger-width)] overflow-y-auto')}
                        >
                            {games.map((g) => (
                                <Menu.Item
                                    key={g.id}
                                    onSelect={() => (g.id === game?.id ? undefined : setActive.mutate({ gameId: g.id }))}
                                    className={cn(menuItemClasses, 'py-1.5', g.id === game?.id && 'bg-edge/60')}
                                >
                                    <Thumb gameKey={g.gameKey} name={g.name} muted={!g.valid} />
                                    <span className={cn('min-w-0 flex-1 truncate', g.id === game?.id && 'font-bold')}>{gameDisplayName(g, t)}</span>
                                    <span className={cn('shrink-0 text-sm', g.valid ? 'text-muted' : 'font-bold text-warning-ink')}>
                                        {g.valid ? gamePlatformLabel(g, t) : t('gameSwitcher.invalid')}
                                    </span>
                                </Menu.Item>
                            ))}
                            {games.length ? <Menu.Separator className="-mx-1 my-1 h-[3px] bg-edge" /> : null}
                            <Menu.Item onSelect={() => void navigate('/settings/games')} className={cn(menuItemClasses, 'font-bold text-acc-text')}>
                                {t('gameSwitcher.addGame')}
                            </Menu.Item>
                        </Menu.Content>
                    </Menu.Portal>
                </Menu.Root>
            )}
        </Bar>
    );
}
