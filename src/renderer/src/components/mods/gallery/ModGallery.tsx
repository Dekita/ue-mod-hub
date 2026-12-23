/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/gallery/ModGallery.tsx
*
* A mod's pictures: the picked one large in a 16:9 frame, over a strip of every thumbnail that
* scrolls sideways, with arrows at its ends while there is more to see. Clicking a thumbnail, or
* Left / Right / Home / End on the strip, picks it; clicking the large picture opens the lightbox.
* The strip always has at least five slots: empty ones pulse while the gallery loads, and the
* thumbnails fade in one after another. A before/after pair shows large as a comparison slider.
* Adult art that is not revealed shows Nexus's blurred copies, so the real pictures are never fetched.
*
*/
import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { NexusImage, NexusImageSet } from '@shared/types';
import { Badge, ChevronLeftIcon, ChevronRightIcon, ExpandIcon, IconButton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { useI18n } from '@/i18n';
import { ArtFallback, ModArt } from '../ModArt';
import { CompareSlider } from './CompareSlider';

/** Slots the strip shows at once; fewer pictures are made up with placeholders. */
const STRIP_SLOTS = 5;
/** Delay between each thumbnail's fade in. */
const FADE_STAGGER_MS = 60;

export interface ModGalleryProps {
    images: readonly NexusImage[];
    /** The search result's thumbnail, shown large until the gallery arrives. */
    placeholder?: Pick<NexusImageSet, 'thumbUrl' | 'blurredThumbUrl'> | null;
    loading?: boolean;
    /** Adult art not revealed yet. */
    hidden?: boolean;
    picked: number;
    onPick: (index: number) => void;
    /** Opens the lightbox at a picture. */
    onExpand: (index: number) => void;
    className?: string;
}

export function ModGallery({ images, placeholder, loading, hidden, picked, onPick, onExpand, className }: ModGalleryProps) {
    const { t } = useI18n();
    const stripRef = useRef<HTMLDivElement>(null);
    const thumbs = useRef<(HTMLButtonElement | null)[]>([]);
    const [canScroll, setCanScroll] = useState({ back: false, forward: false });
    const at = Math.min(picked, Math.max(0, images.length - 1));
    const shown = images[at];

    const updateCanScroll = () => {
        const strip = stripRef.current;
        if (!strip) return;
        const next = { back: strip.scrollLeft > 1, forward: strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 1 };
        setCanScroll((prev) => (prev.back === next.back && prev.forward === next.forward ? prev : next));
    };

    useEffect(() => {
        const strip = stripRef.current;
        if (!strip || typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(() => updateCanScroll());
        observer.observe(strip);
        return () => observer.disconnect();
    }, [images.length]);

    const pick = (index: number, focus: boolean) => {
        onPick(index);
        const thumb = thumbs.current[index];
        if (focus) thumb?.focus({ preventScroll: true });
        thumb?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
    };

    const onStripKey = (event: KeyboardEvent<HTMLDivElement>) => {
        const next = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: images.length - 1 }[event.key];
        if (next === undefined || next < 0 || next >= images.length) return;
        event.preventDefault();
        pick(next, true);
    };

    const page = (direction: 1 | -1) => {
        const strip = stripRef.current;
        strip?.scrollBy({ left: direction * strip.clientWidth, behavior: 'smooth' });
    };

    if (!loading && images.length === 0 && !placeholder?.thumbUrl) return null;

    return (
        <div className={cn('flex flex-col gap-2', className)}>
            {/* The large picture never anchors scrolling: a new one must not move the description. */}
            <div className="umh-frame relative aspect-video w-full [overflow-anchor:none]">
                {shown?.before ? (
                    <>
                        <CompareSlider key={shown.url} before={shown.before} after={shown} title={shown.title} hidden={hidden} className="overflow-hidden rounded-[inherit]" />
                        <IconButton icon={ExpandIcon} label={t('mods.gallery.expand')} variant="secondary" size="sm" className="absolute right-2 bottom-2 z-40" onClick={() => onExpand(at)} />
                    </>
                ) : shown ? (
                    <button
                        type="button"
                        className="group/large block size-full cursor-zoom-in overflow-hidden rounded-[inherit] focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-acc-text"
                        aria-label={t('mods.gallery.openLarge', { index: at + 1, count: images.length })}
                        onClick={() => onExpand(at)}
                    >
                        <ModArt key={shown.url} url={shown.largeUrl} blurredUrl={shown.blurredLargeUrl} blurred={hidden} eager fit="contain" alt={shown.title} className="size-full bg-transparent" />
                    </button>
                ) : placeholder?.thumbUrl ? (
                    <ModArt url={placeholder.thumbUrl} blurredUrl={placeholder.blurredThumbUrl} blurred={hidden} eager fit="contain" className="size-full rounded-[inherit] bg-transparent" />
                ) : (
                    <div aria-hidden className="size-full animate-pulse rounded-[inherit] bg-edge/60 motion-reduce:animate-none" />
                )}
                {shown?.title && !shown.before ? (
                    <p className="pointer-events-none absolute inset-x-2 bottom-2 truncate text-sm font-bold text-heading [text-shadow:0_1px_2px_var(--c-body),0_0_6px_var(--c-body)]">{shown.title}</p>
                ) : null}
            </div>

            {images.length > 1 || loading ? (
                <div className="relative flex items-center">
                    <div
                        ref={stripRef}
                        role="toolbar"
                        aria-label={t('mods.gallery.strip')}
                        onKeyDown={onStripKey}
                        onScroll={updateCanScroll}
                        className="-m-1 flex min-w-0 flex-1 snap-x scroll-px-1 gap-2 overflow-x-auto p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                    >
                        {Array.from({ length: Math.max(STRIP_SLOTS, images.length) }, (_, index) => {
                            const image = images[index];
                            return (
                                <div
                                    key={index}
                                    aria-hidden={image ? undefined : true}
                                    className={cn('relative aspect-video w-[calc((100%-4*0.5rem)/5)] shrink-0 snap-start overflow-hidden rounded-md bg-inset', loading && !image && 'animate-pulse motion-reduce:animate-none')}
                                >
                                    {image ? (
                                        <button
                                            ref={(element) => {
                                                thumbs.current[index] = element;
                                            }}
                                            type="button"
                                            tabIndex={index === at ? 0 : -1}
                                            aria-pressed={index === at}
                                            aria-label={t(image.before ? 'mods.gallery.thumbCompare' : 'mods.gallery.thumb', { index: index + 1, count: images.length })}
                                            onClick={() => pick(index, false)}
                                            style={{ animationDelay: `${Math.min(index, STRIP_SLOTS - 1) * FADE_STAGGER_MS}ms` }}
                                            className={cn(
                                                'block size-full animate-fade-in rounded-md border-3 transition-[border-color,opacity] duration-150 [animation-fill-mode:backwards] focus-visible:outline-3 focus-visible:outline-offset-1 focus-visible:outline-acc-text',
                                                index === at ? 'border-acc-text' : 'border-transparent opacity-80 hover:opacity-100',
                                            )}
                                        >
                                            <ModArt url={image.thumbUrl} blurredUrl={image.blurredThumbUrl} blurred={hidden} className="size-full rounded-[5px]" />
                                        </button>
                                    ) : !loading ? (
                                        <ArtFallback className="opacity-25" />
                                    ) : null}
                                    {image?.before ? (
                                        <Badge tone="neutral" variant="flag" className="pointer-events-none absolute top-1 left-1">
                                            {t('mods.gallery.compare')}
                                        </Badge>
                                    ) : null}
                                </div>
                            );
                        })}
                    </div>
                    {canScroll.back ? <IconButton icon={ChevronLeftIcon} label={t('mods.gallery.earlier')} variant="secondary" size="xs" className="absolute left-1" onClick={() => page(-1)} /> : null}
                    {canScroll.forward ? <IconButton icon={ChevronRightIcon} label={t('mods.gallery.later')} variant="secondary" size="xs" className="absolute right-1" onClick={() => page(1)} /> : null}
                </div>
            ) : null}
        </div>
    );
}
