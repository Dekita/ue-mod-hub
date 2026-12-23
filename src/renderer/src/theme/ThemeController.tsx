/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/theme/ThemeController.tsx
* 
* Applies the selected theme and font settings to the document root, rendering nothing itself.
* 
*/
import { useEffect, useLayoutEffect } from 'react';
import { useActiveGame, useActiveGameDefinition, useGameCatalog, useSettings } from '@/data';
import { cn } from '@/lib/cn';
import { applyFonts } from './fonts';
import { applyTheme, backgroundUrl, resolveTheme } from './registry';

/**
 * Applies settings.appearance.theme to :root whenever it (or the active game's definition, or the
 * game catalog that holds the game themes) changes, and the font settings whenever they change. Renders nothing.
 */
export function ThemeController() {
    const theme = useSettings().data?.appearance.theme;
    const definition = useActiveGameDefinition();
    const catalog = useGameCatalog().data;
    useEffect(() => {
        if (theme) applyTheme(resolveTheme(theme, definition, catalog));
    }, [theme, definition, catalog]);
    const appearance = useSettings().data?.appearance;
    const textFont = appearance?.textFont;
    const headingFont = appearance?.headingFont;
    const textSize = appearance?.textSize;
    useEffect(() => {
        if (textFont && headingFont && textSize) applyFonts({ textFont, headingFont, textSize });
    }, [textFont, headingFont, textSize]);
    return null;
}

const OPACITY_VAR = '--umh-backdrop-opacity';

/** 0.35 (the default) lands on the mockup's 16%; the full slider range stays readable. */
const backdropOpacity = (amount: number) => (amount <= 0 ? 0 : 0.04 + Math.min(1, amount) * 0.34);

/**
 * Sets the backdrop strength without React (used while dragging the slider, so only the
 * compositor works). The committed value is applied by <Backdrop/> from settings.
 */
export function previewBackdropAmount(amount: number) {
    document.documentElement.style.setProperty(OPACITY_VAR, String(backdropOpacity(amount)));
}

/**
 * The active game's artwork, dim, filling the window behind the chrome and content
 * (settings.appearance.background / backgroundOpacity). Opacity is a CSS variable so changing it
 * never re-renders anything; no blur filter (a full-window filter layer is expensive to repaint).
 */
export function Backdrop({ className }: { className?: string }) {
    const appearance = useSettings().data?.appearance;
    const catalog = useGameCatalog().data;
    const { game } = useActiveGame();
    const url = backgroundUrl(appearance?.background, catalog, game?.gameKey);
    const amount = Math.min(1, Math.max(0, appearance?.backgroundOpacity ?? 0));
    useLayoutEffect(() => previewBackdropAmount(amount), [amount]);
    if (!url) return null;
    return (
        <div aria-hidden className={cn('pointer-events-none absolute inset-0 overflow-hidden', className)}>
            <img
                key={url}
                src={url}
                alt=""
                decoding="async"
                className="size-full animate-fade-in object-cover will-change-[opacity]"
                style={{ opacity: `var(${OPACITY_VAR}, 0.16)` }}
                draggable={false}
            />
        </div>
    );
}
