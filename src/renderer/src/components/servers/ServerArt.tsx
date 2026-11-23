import { useState } from 'react';
import { Server } from 'lucide-react';
import type { ServerEntry } from '@shared/types';
import { cn } from '@/lib/cn';
import { safeImageUrl } from '@/lib/safe-url';

function UntrustedImage({ url, className }: { url: string | null; className?: string }) {
    const safe = url ? safeImageUrl(url) : null;
    const [failed, setFailed] = useState(false);
    if (!safe || failed) return null;
    return (
        <img
            src={safe}
            alt=""
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            draggable={false}
            onError={() => setFailed(true)}
            className={className}
        />
    );
}

/** Splash image of a server (untrusted URL, https only) with its logo, or a neutral fallback. Fills its box. */
export function ServerArt({ server, className, logoClassName }: { server: Pick<ServerEntry, 'splashUrl' | 'logoUrl'>; className?: string; logoClassName?: string }) {
    return (
        <div className={cn('relative overflow-hidden bg-linear-to-br from-surface-3 to-surface-2', className)}>
            <div className="absolute inset-0 flex items-center justify-center text-fg-subtle/60">
                <Server className="size-8" aria-hidden />
            </div>
            <UntrustedImage url={server.splashUrl} className="absolute inset-0 size-full object-cover" />
            {server.logoUrl ? (
                <div className={cn('absolute bottom-2 left-2 overflow-hidden rounded-md border border-white/20 bg-black/40 shadow-sm', logoClassName ?? 'size-10')}>
                    <UntrustedImage url={server.logoUrl} className="size-full object-cover" />
                </div>
            ) : null}
        </div>
    );
}
