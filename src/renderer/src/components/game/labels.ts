import type { ManagedGame } from '@shared/types';
import type { TFunction } from '@/i18n';

/** "Steam" / "Steam · Demo" style label for a managed game. */
export function gamePlatformLabel(game: Pick<ManagedGame, 'platform' | 'variant'>, t: TFunction): string {
    const platform = t(`platforms.${game.platform}`);
    return game.variant === 'game' ? platform : `${platform} · ${t(`variants.${game.variant}`)}`;
}

/** True when the game's mods generally need UE4SS and it is missing. */
export function needsModloader(game: ManagedGame): boolean {
    return game.modloader.required && game.modloader.state === 'notInstalled';
}

/** Palworld (game or server) is the only game with a server browser. */
export function hasServerBrowser(game: ManagedGame | null | undefined): boolean {
    return game?.gameKey === 'palworld';
}
