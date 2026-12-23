/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/gallery/ModBackdrop.tsx
*
* The picked gallery picture as a soft backdrop behind a mod's details. It uses the copy Nexus
* already blurred (no `filter: blur` here), dimmed so text over it keeps its contrast. A new
* picture fades in over the last once it has loaded, and the pictures under it are dropped when
* its fade ends. Fills its positioned, clipping parent.
*
*/
import { useCallback, useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/cn';
import { nexusImageUrl } from '@/lib/safe-url';

interface Layer {
    id: number;
    src: string;
}

export interface ModBackdropProps {
    /** UNTRUSTED URL of a blurred picture (a `blurredLargeUrl`); none shows nothing. */
    src: string | null | undefined;
    className?: string;
}

export function ModBackdrop({ src, className }: ModBackdropProps) {
    const safe = src ? nexusImageUrl(src) : null;
    const [layers, setLayers] = useState<Layer[]>(() => (safe ? [{ id: 0, src: safe }] : []));
    const top = layers.at(-1);
    // Adjusting state while rendering (React's "storing information from previous renders").
    if (!safe && layers.length > 0) setLayers([]);
    else if (safe && top?.src !== safe) setLayers([...layers, { id: (top?.id ?? 0) + 1, src: safe }]);

    const dropBelow = useCallback((id: number) => setLayers((previous) => previous.slice(Math.max(0, previous.findIndex((layer) => layer.id === id)))), []);
    if (layers.length === 0) return null;
    return (
        <div aria-hidden className={cn('pointer-events-none absolute inset-0 -z-10 overflow-hidden', className)}>
            {layers.map((layer) => (
                <BackdropLayer key={layer.id} src={layer.src} onShown={() => dropBelow(layer.id)} />
            ))}
            {/* Keeps text over the backdrop at full contrast in every theme. */}
            <div className="absolute inset-0 bg-[color-mix(in_oklab,var(--c-panel)_72%,transparent)]" />
        </div>
    );
}

/** Fade length; the layers under one are dropped once it has had time to finish. */
const FADE_MS = 300;

function BackdropLayer({ src, onShown }: { src: string; onShown: () => void }) {
    const [loaded, setLoaded] = useState(false);
    const settleIfComplete = useCallback((image: HTMLImageElement | null) => {
        if (image?.complete && image.naturalWidth > 0) setLoaded(true);
    }, []);
    const shown = useRef(onShown);
    useEffect(() => {
        shown.current = onShown;
    });
    // A timer rather than transitionend: a cached picture can appear without any transition.
    useEffect(() => {
        if (!loaded) return;
        const timer = window.setTimeout(() => shown.current(), FADE_MS + 50);
        return () => window.clearTimeout(timer);
    }, [loaded]);
    return (
        <img
            ref={settleIfComplete}
            src={src}
            alt=""
            decoding="async"
            referrerPolicy="no-referrer"
            draggable={false}
            onLoad={() => setLoaded(true)}
            onError={() => setLoaded(true)}
            className={cn('absolute inset-0 size-full scale-110 object-cover transition-opacity duration-300 motion-reduce:duration-[1ms]', loaded ? 'opacity-100' : 'opacity-0')}
        />
    );
}
