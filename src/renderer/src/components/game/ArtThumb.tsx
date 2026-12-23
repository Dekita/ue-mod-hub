/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/game/ArtThumb.tsx
* 
* Draws small cached canvas thumbnails of large images, decoded off the main thread, with a lazy img
* fallback.
* 
*/
import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/cn';

/**
 * Small thumbnails of big images (backdrops are ~1920×1080). Showing 30 of those as <img> tiles
 * makes Chromium keep 30 full-size decoded bitmaps (~8 MB each) and stalls while decoding them.
 * Here each image is decoded once off the main thread, scaled down to a small ImageBitmap, kept in
 * a cache, and drawn into a <canvas>. Decoding runs two at a time. Falls back to a lazy <img>.
 */
const THUMB_WIDTH = 320;
const cache = new Map<string, Promise<ImageBitmap | null>>();
const queue: (() => void)[] = [];
let running = 0;

function schedule<T>(task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const run = () => {
            running++;
            task()
                .then(resolve, reject)
                .finally(() => {
                    running--;
                    queue.shift()?.();
                });
        };
        if (running < 2) run();
        else queue.push(run);
    });
}

function loadThumbnail(url: string): Promise<ImageBitmap | null> {
    let hit = cache.get(url);
    if (!hit) {
        hit = schedule(async () => {
            if (typeof createImageBitmap !== 'function') return null;
            const img = new Image();
            img.decoding = 'async';
            img.src = url;
            await img.decode();
            const scale = Math.min(1, THUMB_WIDTH / (img.naturalWidth || THUMB_WIDTH));
            return createImageBitmap(img, { resizeWidth: Math.max(1, Math.round((img.naturalWidth || THUMB_WIDTH) * scale)), resizeQuality: 'medium' });
        }).catch(() => null);
        cache.set(url, hit);
    }
    return hit;
}

export function ArtThumb({ url, className }: { url: string; className?: string }) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const [failed, setFailed] = useState<string | null>(null);
    useEffect(() => {
        let alive = true;
        void loadThumbnail(url).then((bitmap) => {
            if (!alive) return;
            const el = canvas.current;
            const ctx = el?.getContext('2d');
            if (!bitmap || !el || !ctx) return setFailed(url);
            el.width = bitmap.width;
            el.height = bitmap.height;
            ctx.drawImage(bitmap, 0, 0);
            el.dataset.ready = 'true';
        });
        return () => {
            alive = false;
        };
    }, [url]);
    if (failed === url) return <img src={url} alt="" loading="lazy" decoding="async" draggable={false} className={cn('object-cover', className)} />;
    return <canvas ref={canvas} aria-hidden width={16} height={9} className={cn('bg-inset object-cover opacity-0 transition-opacity duration-200 data-[ready=true]:opacity-100', className)} />;
}
