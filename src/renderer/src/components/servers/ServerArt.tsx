import { useState } from 'react';
import type { ServerEntry } from '@shared/types';
import { GameArt } from '@/components/game/GameArt';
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

/** Splash image of a server (untrusted URL, https only) with its logo, over the game's key art (shown when the server has none). Fills its box. */
export function ServerArt({ server, className, logoClassName }: { server: Pick<ServerEntry, 'splashUrl' | 'logoUrl' | 'gameKey'>; className?: string; logoClassName?: string }) {
    return (
        <div className={cn('relative overflow-hidden bg-edge', className)}>
            <GameArt gameKey={server.gameKey} name={server.gameKey} className="absolute inset-0 size-full opacity-60" />
            <UntrustedImage url={server.splashUrl} className="absolute inset-0 size-full object-cover" />
            {server.logoUrl ? (
                <div className={cn('absolute bottom-2 left-2 overflow-hidden rounded-md border-3 border-edge2 bg-inset', logoClassName ?? 'size-10')}>
                    <UntrustedImage url={server.logoUrl} className="size-full object-cover" />
                </div>
            ) : null}
        </div>
    );
}
