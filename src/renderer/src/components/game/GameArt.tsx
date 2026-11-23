import { useState } from 'react';
import { cn } from '@/lib/cn';
import { gameArtUrl } from '@/theme/registry';

export interface GameArtProps {
    gameKey: string | null | undefined;
    /** Used for the fallback monogram of custom games. */
    name: string;
    className?: string;
    /** Dim the art (e.g. invalid install). */
    muted?: boolean;
}

function hue(text: string): number {
    let h = 0;
    for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) % 360;
    return h;
}

/**
 * Key art for a game (bundled under public/img/<gameKey>/), or a tinted monogram for games
 * without art. Always fills its box; size it with className (aspect-video, size-10…).
 */
export function GameArt({ gameKey, name, className, muted }: GameArtProps) {
    const url = gameArtUrl(gameKey);
    const [failed, setFailed] = useState(false);
    if (url && !failed) {
        return (
            <img
                src={url}
                alt=""
                draggable={false}
                onError={() => setFailed(true)}
                className={cn('object-cover', muted && 'opacity-40 grayscale', className)}
            />
        );
    }
    const h = hue(name);
    const initials = name
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((w) => w[0]?.toUpperCase())
        .join('');
    return (
        <div
            aria-hidden
            className={cn('flex items-center justify-center font-bold text-white/90', muted && 'opacity-50', className)}
            style={{ background: `linear-gradient(135deg, hsl(${h} 45% 32%), hsl(${(h + 40) % 360} 50% 18%))` }}
        >
            <span className="text-[clamp(10px,35cqh,28px)]">{initials}</span>
        </div>
    );
}
