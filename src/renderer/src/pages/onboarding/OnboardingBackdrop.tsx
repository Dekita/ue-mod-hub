/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/onboarding/OnboardingBackdrop.tsx
* 
* Renders the dimmed game art behind the onboarding panel, falling back to a default game.
* 
*/
import { useActiveGame, useGameCatalog, useSettings } from '@/data';
import { backgroundUrl } from '@/theme/registry';

/** The dim game art behind the panel; falls back to a first game (or Palworld) before one is active. */
export function OnboardingBackdrop() {
    const appearance = useSettings().data?.appearance;
    const catalog = useGameCatalog().data;
    const { game, games } = useActiveGame();
    const fallbackKey = games[0]?.gameKey ?? 'palworld';
    const url =
        backgroundUrl(appearance?.background, catalog, game?.gameKey) ??
        backgroundUrl(`${fallbackKey}:1`, catalog, null) ??
        backgroundUrl('palworld:1', catalog, null) ??
        catalog?.find((def) => def.art.backgrounds.length > 0)?.art.backgrounds[0] ??
        null;
    const amount = Math.min(1, Math.max(0, appearance?.backgroundOpacity ?? 0.35));
    if (!url || amount === 0) return null;
    return (
        <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
            <img key={url} src={url} alt="" draggable={false} decoding="async" className="size-full animate-fade-in object-cover" style={{ opacity: 0.04 + amount * 0.34 }} />
        </div>
    );
}
