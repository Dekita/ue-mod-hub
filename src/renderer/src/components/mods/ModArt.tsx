/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/ModArt.tsx
*
* Displays a mod picture lazily without a referrer: a pulse while it loads, a fade in once it has,
* a dark striped tile if it fails, and Nexus's own blurred copy for hidden adult art.
*
*/
import { memo, useCallback, useState } from 'react';
import { cn } from '@/lib/cn';
import { nexusImageUrl } from '@/lib/safe-url';

export interface ModArtProps {
    /** UNTRUSTED image URL; only https pictures on Nexus Mods are loaded. Prefer a thumbnail in lists. */
    url: string | null | undefined;
    /**
     * UNTRUSTED URL of the same picture blurred by Nexus. Shown instead of `url` while `blurred`, so
     * the real picture is never downloaded; without one, `url` is blurred here.
     */
    blurredUrl?: string | null;
    className?: string;
    /** Hide the picture (adult content not revealed yet). */
    blurred?: boolean;
    /** Dim (disabled mod). */
    muted?: boolean;
    /** Load immediately instead of lazily (above-the-fold headers). */
    eager?: boolean;
    /** Fill the box, cropping (default), or fit the whole picture inside it. */
    fit?: 'cover' | 'contain';
    /** Text alternative; decorative ("") by default, as cards name the mod next to it. */
    alt?: string;
}

/** The striped tile shown when there is no picture, or it failed to load. */
export function ArtFallback({ muted, className }: { muted?: boolean; className?: string }) {
    return <div aria-hidden className={cn('size-full bg-[repeating-linear-gradient(135deg,transparent_0_14px,var(--c-edge)_14px_17px)] opacity-60', muted && 'opacity-30', className)} />;
}

/**
 * Mod picture: lazy-loaded, never sends a referrer, fills its box. While it loads its box pulses;
 * it fades in once decoded, at once when it came from the cache. A failure (or no picture) shows the
 * striped fallback tile.
 */
export const ModArt = memo(function ModArt({ url, blurredUrl, className, blurred, muted, eager, fit = 'cover', alt = '' }: ModArtProps) {
    const serverBlur = blurred ? (blurredUrl ? nexusImageUrl(blurredUrl) : null) : null;
    const safe = serverBlur ?? (url ? nexusImageUrl(url) : null);
    // Blurred here only when Nexus sent no blurred copy.
    const cssBlur = Boolean(blurred) && !serverBlur;
    return (
        <div className={cn('relative overflow-hidden bg-inset', className)}>
            {safe ? <ArtImage key={safe} src={safe} alt={alt} eager={eager} fit={fit} cssBlur={cssBlur} serverBlur={Boolean(serverBlur)} muted={muted} /> : <ArtFallback muted={muted} />}
        </div>
    );
});

interface ArtImageProps {
    src: string;
    alt: string;
    eager?: boolean;
    fit: 'cover' | 'contain';
    cssBlur: boolean;
    serverBlur: boolean;
    muted?: boolean;
}

/** One picture; keyed by its URL, so another picture starts over (pulse, then fade in). */
function ArtImage({ src, alt, eager, fit, cssBlur, serverBlur, muted }: ArtImageProps) {
    const [state, setState] = useState<'loading' | 'loaded' | 'failed'>('loading');
    // A cached picture can finish before onLoad is attached: check once it mounts.
    const settleIfComplete = useCallback((image: HTMLImageElement | null) => {
        if (image?.complete && image.naturalWidth > 0) setState('loaded');
    }, []);
    if (state === 'failed') return <ArtFallback muted={muted} />;
    return (
        <>
            {state === 'loading' ? <div aria-hidden className="absolute inset-0 animate-pulse bg-edge/60 motion-reduce:animate-none" /> : null}
            <img
                ref={settleIfComplete}
                src={src}
                alt={alt}
                loading={eager ? 'eager' : 'lazy'}
                decoding="async"
                referrerPolicy="no-referrer"
                draggable={false}
                onLoad={() => setState('loaded')}
                onError={() => setState('failed')}
                className={cn(
                    'relative size-full transition-[filter,opacity] duration-150',
                    // A blurred picture always fills the box, so no sharp edge of the frame shows.
                    fit === 'contain' && !cssBlur && !serverBlur ? 'object-contain' : 'object-cover',
                    state === 'loading' && 'opacity-0',
                    cssBlur && 'scale-110 blur-xl',
                    serverBlur && 'scale-105',
                    muted && 'opacity-45 grayscale',
                )}
            />
        </>
    );
}
