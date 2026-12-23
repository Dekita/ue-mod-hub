/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/game/labels.ts
* 
* Builds the display name and platform label for a managed or detected game and its variant.
* 
*/
import type { ManagedGame } from '@shared/types';
import type { TFunction } from '@/i18n';

type NamedGame = Pick<ManagedGame, 'name' | 'variant'>;

/**
 * The name to show for a game install: "Palworld Dedicated Server", "Stellar Blade Demo". Names
 * that already say it (a custom "My Game Demo", a detected "Palworld Dedicated Server") are kept.
 * Use this everywhere a game's name is shown, so every screen names a variant the same way.
 */
export function gameDisplayName(game: NamedGame, t: TFunction): string {
    if (game.variant === 'game') return game.name;
    const full = t(`gameName.${game.variant}`, { name: game.name });
    const at = full.indexOf(game.name);
    if (at < 0) return full;
    const extra = (full.slice(0, at) + full.slice(at + game.name.length)).trim().toLowerCase();
    return extra && game.name.toLowerCase().includes(extra) ? game.name : full;
}

/** "Steam" / "Epic Games": the store an install came from. The variant is in its display name. */
export function gamePlatformLabel(game: Pick<ManagedGame, 'platform'>, t: TFunction): string {
    return t(`platforms.${game.platform}`);
}
