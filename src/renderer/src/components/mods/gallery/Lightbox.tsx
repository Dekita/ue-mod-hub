/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/gallery/Lightbox.tsx
*
* Full-window viewer for a mod's gallery: the full-size picture fitted to the window, its caption
* and place ("3 / 12"), previous / next by button or arrow keys (Home / End jump to the ends), and
* Esc or the ✕ to close. A before/after pair shows as a comparison slider.
*
*/
import { useEffect } from 'react';
import { Dialog as DialogPrimitive } from 'radix-ui';
import type { NexusImage } from '@shared/types';
import { ChevronLeftIcon, ChevronRightIcon, CloseButton, IconButton, keepOpenForToasts } from '@/components/ui';
import { PlainText } from '@/components/safe';
import { useI18n } from '@/i18n';
import { nexusImageUrl } from '@/lib/safe-url';
import { ModArt } from '../ModArt';
import { CompareSlider } from './CompareSlider';

export interface LightboxProps {
    images: readonly NexusImage[];
    /** The picture shown; null closes the viewer. */
    index: number | null;
    onIndexChange: (index: number | null) => void;
    /** UNTRUSTED mod name, for the viewer's accessible title. */
    modName: string;
    hidden?: boolean;
}

export function Lightbox({ images, index, onIndexChange, modName, hidden }: LightboxProps) {
    const { t } = useI18n();
    const open = index !== null && images.length > 0;
    const current = open ? (images[Math.min(index, images.length - 1)] ?? null) : null;
    const at = open ? Math.min(index, images.length - 1) : 0;
    const go = (next: number) => onIndexChange((next + images.length) % images.length);

    // Fetch the neighbours' full pictures ahead, so stepping through is instant.
    useEffect(() => {
        if (!open || hidden || images.length < 2) return;
        for (const offset of [1, -1]) {
            const neighbour = images[(at + offset + images.length) % images.length];
            const src = neighbour ? nexusImageUrl(neighbour.url) : null;
            if (!src) continue;
            const preload = new Image();
            preload.referrerPolicy = 'no-referrer';
            preload.src = src;
        }
    }, [open, hidden, images, at]);

    return (
        <DialogPrimitive.Root open={open} onOpenChange={(next) => (next ? undefined : onIndexChange(null))}>
            <DialogPrimitive.Portal>
                <DialogPrimitive.Overlay className="fixed inset-0 z-[60] animate-fade-in bg-[color-mix(in_oklab,var(--c-body)_94%,transparent)]" />
                <DialogPrimitive.Content
                    className="fixed inset-0 z-[60] flex animate-fade-in flex-col gap-3 px-6 pt-[calc(var(--titlebar-h)+14px)] pb-5 outline-none"
                    onPointerDownOutside={keepOpenForToasts}
                    onInteractOutside={keepOpenForToasts}
                    onKeyDown={(event) => {
                        // The comparison slider uses the arrow keys itself.
                        if (images.length < 2 || (event.target instanceof HTMLInputElement && event.target.type === 'range')) return;
                        const next = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: images.length - 1 }[event.key];
                        if (next === undefined) return;
                        event.preventDefault();
                        go(next);
                    }}
                >
                    <div className="flex shrink-0 items-center gap-4">
                        <div className="min-w-0 flex-1">
                            <DialogPrimitive.Title className="umh-h3 truncate">
                                <PlainText text={modName} lines={1} />
                            </DialogPrimitive.Title>
                            <DialogPrimitive.Description className="truncate text-sm text-muted tabular">
                                {t('mods.gallery.position', { index: at + 1, count: images.length })}
                                {current?.title ? ' · ' : null}
                                {current?.title ? <PlainText text={current.title} /> : null}
                            </DialogPrimitive.Description>
                        </div>
                        <DialogPrimitive.Close asChild>
                            <CloseButton label={t('common.close')} />
                        </DialogPrimitive.Close>
                    </div>
                    <div className="relative flex min-h-0 flex-1 items-center gap-3">
                        {images.length > 1 ? <IconButton icon={ChevronLeftIcon} label={t('mods.gallery.previous')} variant="secondary" onClick={() => go(at - 1)} /> : null}
                        <div className="relative size-full min-w-0 overflow-hidden rounded-lg">
                            {current?.before ? (
                                <CompareSlider key={current.url} before={current.before} after={current} title={current.title} hidden={hidden} quality="full" />
                            ) : current ? (
                                <ModArt key={current.url} url={current.url} blurredUrl={current.blurredLargeUrl} blurred={hidden} eager fit="contain" alt={current.title} className="size-full bg-transparent" />
                            ) : null}
                        </div>
                        {images.length > 1 ? <IconButton icon={ChevronRightIcon} label={t('mods.gallery.next')} variant="secondary" onClick={() => go(at + 1)} /> : null}
                    </div>
                </DialogPrimitive.Content>
            </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
    );
}
