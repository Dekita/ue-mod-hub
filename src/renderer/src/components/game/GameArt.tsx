/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/game/GameArt.tsx
* 
* Shows a game's catalog card art, falling back to a plain tile with the game name.
* 
*/
import { useState } from 'react';
import { useGameDefinition } from '@/data';
import { cn } from '@/lib/cn';

export interface GameArtProps {
    /** Catalog key; the card art comes from the game's definition (`art.card`). */
    gameKey: string | null | undefined;
    /** Shown on the plain tile when the game has no art. */
    name: string;
    className?: string;
    /** Dim the art (e.g. invalid install). */
    muted?: boolean;
    /** Use this image instead of the game's card art (e.g. a backdrop thumbnail). */
    src?: string | null;
}

/**
 * Key art for a game (from its definition), or a plain card-coloured tile with the game's name
 * (initials on tiny thumbnails) when it has none or the image fails. Always fills its box; size it
 * with className (aspect-video, h-[54px] w-[96px]…).
 */
export function GameArt({ gameKey, name, className, muted, src }: GameArtProps) {
    const definition = useGameDefinition(gameKey);
    const url = src === undefined ? (definition?.art.card ?? null) : src;
    const [failed, setFailed] = useState<string | null>(null);
    if (url && failed !== url) {
        return (
            <img
                src={url}
                alt=""
                draggable={false}
                decoding="async"
                onError={() => setFailed(url)}
                className={cn('bg-card object-cover', muted && 'opacity-40 grayscale', className)}
            />
        );
    }
    const initials = name
        .split(/[\s:]+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((w) => w[0]?.toUpperCase())
        .join('');
    return (
        <div aria-hidden className={cn('@container flex items-center justify-center overflow-hidden bg-card text-center', muted && 'opacity-50', className)}>
            <span className="line-clamp-2 px-[8%] text-[clamp(0.75rem,9cqw,1.375rem)] leading-tight font-bold text-muted @max-[110px]:hidden">{name}</span>
            <span className="hidden text-xs font-bold text-muted @max-[110px]:block">{initials}</span>
        </div>
    );
}
