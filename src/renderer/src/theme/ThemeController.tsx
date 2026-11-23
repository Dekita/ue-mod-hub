import { useEffect } from 'react';
import { useActiveGame, useSettings } from '@/data';
import { cn } from '@/lib/cn';
import { applyTheme, backgroundUrl } from './registry';

/**
 * Applies settings.appearance.theme to :root whenever it (or, for the 'auto' theme, the active
 * game) changes. Renders nothing.
 */
export function ThemeController() {
    const theme = useSettings().data?.appearance.theme;
    const gameKey = useActiveGame().game?.gameKey ?? null;
    useEffect(() => {
        if (theme) applyTheme(theme, gameKey);
    }, [theme, gameKey]);
    return null;
}

/**
 * The active game's artwork, dim and slightly blurred, filling the window behind the chrome and
 * content (settings.appearance.background / backgroundOpacity).
 */
export function Backdrop({ className }: { className?: string }) {
    const appearance = useSettings().data?.appearance;
    const { game } = useActiveGame();
    const url = backgroundUrl(appearance?.background ?? null, game?.gameKey ?? null);
    const amount = Math.min(1, Math.max(0, appearance?.backgroundOpacity ?? 0));
    if (!url || amount === 0) return null;
    // 0.35 (the default) lands on the mockup's 16%; the full slider range stays readable.
    const opacity = 0.04 + amount * 0.34;
    return (
        <div aria-hidden className={cn('pointer-events-none absolute inset-0 overflow-hidden', className)}>
            <img
                key={url}
                src={url}
                alt=""
                className="size-full scale-[1.02] animate-fade-in object-cover blur-[2px]"
                style={{ opacity }}
                draggable={false}
            />
        </div>
    );
}
