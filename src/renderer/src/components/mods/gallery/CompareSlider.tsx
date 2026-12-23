/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/gallery/CompareSlider.tsx
*
* A before/after comparison: the after picture, with the before picture over it up to a divider
* the user drags. The divider is a real range input stretched over both pictures and drawn
* invisible, so a click or drag anywhere moves it, Tab reaches it, arrow keys move it and screen
* readers announce it. Nothing animates, so it needs nothing for reduced motion.
*
*/
import { useState } from 'react';
import type { NexusImageSet } from '@shared/types';
import { cn } from '@/lib/cn';
import { useI18n } from '@/i18n';
import { ModArt } from '../ModArt';

export interface CompareSliderProps {
    before: NexusImageSet;
    after: NexusImageSet;
    /** UNTRUSTED caption, named in each half's text alternative. */
    title?: string;
    /** Adult art not revealed yet: both halves show Nexus's blurred copies. */
    hidden?: boolean;
    /** `large` (gallery) or `full` (lightbox) picture size. */
    quality?: 'large' | 'full';
    className?: string;
}

export function CompareSlider({ before, after, title, hidden, quality = 'large', className }: CompareSliderProps) {
    const { t } = useI18n();
    const [position, setPosition] = useState(50);
    const src = (set: NexusImageSet) => (quality === 'full' ? set.url : set.largeUrl);
    const label = (side: string) => (title ? `${title}, ${side}` : side);
    return (
        <div className={cn('group relative isolate size-full select-none', className)}>
            <ModArt url={src(after)} blurredUrl={after.blurredLargeUrl} blurred={hidden} eager fit="contain" alt={label(t('mods.gallery.after'))} className="absolute inset-0" />
            <div className="absolute inset-0" style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}>
                <ModArt url={src(before)} blurredUrl={before.blurredLargeUrl} blurred={hidden} eager fit="contain" alt={label(t('mods.gallery.before'))} className="size-full" />
            </div>
            <span aria-hidden className="pointer-events-none absolute top-2 left-2 z-10 rounded-md bg-[color-mix(in_oklab,var(--c-body)_80%,transparent)] px-2 py-0.5 text-xs font-bold text-heading">
                {t('mods.gallery.before')}
            </span>
            <span aria-hidden className="pointer-events-none absolute top-2 right-2 z-10 rounded-md bg-[color-mix(in_oklab,var(--c-body)_80%,transparent)] px-2 py-0.5 text-xs font-bold text-heading">
                {t('mods.gallery.after')}
            </span>
            <div aria-hidden className="pointer-events-none absolute inset-y-0 z-10 w-[3px] -translate-x-1/2 bg-heading shadow-[0_0_0_1px_var(--c-edge2)]" style={{ left: `${position}%` }}>
                <span className="absolute top-1/2 left-1/2 grid size-8 -translate-1/2 place-items-center rounded-full border-3 border-edge2 bg-heading text-body">
                    <svg viewBox="0 0 18 18" className="size-4" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round">
                        <path d="M6.5 4.5L2 9l4.5 4.5M11.5 4.5L16 9l-4.5 4.5" />
                    </svg>
                </span>
            </div>
            <input
                type="range"
                min={0}
                max={100}
                value={position}
                onChange={(event) => setPosition(event.currentTarget.valueAsNumber)}
                aria-label={t('mods.gallery.compareLabel')}
                aria-valuetext={t('mods.gallery.compareValue', { before: position, after: 100 - position })}
                className="peer absolute inset-0 z-20 m-0 size-full cursor-ew-resize appearance-none bg-transparent opacity-0"
            />
            <span aria-hidden className="pointer-events-none absolute inset-0 z-30 rounded-[inherit] peer-focus-visible:outline-3 peer-focus-visible:-outline-offset-3 peer-focus-visible:outline-acc-text" />
        </div>
    );
}
