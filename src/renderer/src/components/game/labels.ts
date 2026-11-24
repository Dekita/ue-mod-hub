import type { ManagedGame } from '@shared/types';
import type { TFunction } from '@/i18n';

/** "Steam" / "Steam · Demo" style label for a managed game. */
export function gamePlatformLabel(game: Pick<ManagedGame, 'platform' | 'variant'>, t: TFunction): string {
    const platform = t(`platforms.${game.platform}`);
    return game.variant === 'game' ? platform : `${platform} · ${t(`variants.${game.variant}`)}`;
}

/** Palworld (game or server) is the only game with a server browser. */
export function hasServerBrowser(game: ManagedGame | null | undefined): boolean {
    return game?.gameKey === 'palworld';
}
