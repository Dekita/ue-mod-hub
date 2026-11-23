import { useEffect } from 'react';
import { useActiveGame, useSettings } from '@/data';
import { cn } from '@/lib/cn';
import { applyTheme, backgroundUrl } from './registry';

/** Applies settings.appearance.theme to :root whenever it changes. Renders nothing. */
export function ThemeController() {
    const theme = useSettings().data?.appearance.theme;
    useEffect(() => {
        if (theme) applyTheme(theme);
    }, [theme]);
    return null;
}

/**
 * Game artwork behind the app, from settings.appearance.background/backgroundOpacity.
 * A scrim in the theme's base colour keeps text readable at any opacity.
 */
export function Backdrop({ className }: { className?: string }) {
    const appearance = useSettings().data?.appearance;
    const { game } = useActiveGame();
    const url = backgroundUrl(appearance?.background ?? null, game?.gameKey ?? null);
    const opacity = Math.min(1, Math.max(0, appearance?.backgroundOpacity ?? 0));
    if (!url || opacity === 0) return null;
    return (
        <div aria-hidden className={cn('pointer-events-none absolute inset-0 overflow-hidden', className)}>
            <img
                key={url}
                src={url}
                alt=""
                className="size-full animate-fade-in object-cover"
                style={{ opacity: 0.15 + opacity * 0.75 }}
                draggable={false}
            />
            <div
                className="absolute inset-0"
                style={{
                    background:
                        'linear-gradient(180deg, color-mix(in oklab, var(--c-surface-0) 55%, transparent) 0%, color-mix(in oklab, var(--c-surface-0) 80%, transparent) 55%, var(--c-surface-0) 100%)',
                }}
            />
        </div>
    );
}
