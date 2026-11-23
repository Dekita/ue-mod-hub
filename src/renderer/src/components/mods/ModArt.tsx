import { memo, useState } from 'react';
import { Package } from 'lucide-react';
import { cn } from '@/lib/cn';
import { safeImageUrl } from '@/lib/safe-url';

export interface ModArtProps {
    /** UNTRUSTED image URL; only https is loaded. */
    url: string | null | undefined;
    className?: string;
    /** Blur the picture (adult content not revealed yet). */
    blurred?: boolean;
    /** Dim (disabled mod). */
    muted?: boolean;
    /** Load immediately instead of lazily (above-the-fold headers). */
    eager?: boolean;
}

/** Mod picture: lazy-loaded, never sends a referrer, falls back to a neutral tile. Fills its box. */
export const ModArt = memo(function ModArt({ url, className, blurred, muted, eager }: ModArtProps) {
    const safe = url ? safeImageUrl(url) : null;
    const [failed, setFailed] = useState<string | null>(null);
    const show = safe && failed !== safe;
    return (
        <div className={cn('relative overflow-hidden bg-surface-3', className)}>
            {show ? (
                <img
                    src={safe}
                    alt=""
                    loading={eager ? 'eager' : 'lazy'}
                    decoding="async"
                    referrerPolicy="no-referrer"
                    draggable={false}
                    onError={() => setFailed(safe)}
                    className={cn(
                        'size-full object-cover transition-[filter,opacity] duration-200',
                        blurred && 'scale-110 blur-xl',
                        muted && 'opacity-45 grayscale',
                    )}
                />
            ) : (
                <div aria-hidden className={cn('flex size-full items-center justify-center bg-gradient-to-br from-surface-3 to-surface-2 text-fg-subtle', muted && 'opacity-60')}>
                    <Package className="size-[40%] max-h-8 max-w-8" />
                </div>
            )}
        </div>
    );
});
