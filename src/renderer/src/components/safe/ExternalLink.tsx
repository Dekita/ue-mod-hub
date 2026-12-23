/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/safe/ExternalLink.tsx
* 
* Opens http(s) links in the OS browser through the main process, never in the app window.
* 
*/
import type { MouseEvent, ReactNode } from 'react';
import { call, errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { safeLinkUrl } from '@/lib/safe-url';
import { toast } from '@/components/ui/Toast';

/** Opens an http(s) URL in the OS browser through main. Never navigates the app window. */
export async function openExternal(url: string): Promise<void> {
    const safe = safeLinkUrl(url);
    if (!safe) return;
    try {
        await call('app.openExternal', { url: safe });
    } catch (error) {
        toast.error(errorMessage(error));
    }
}

export interface ExternalLinkProps {
    /** Untrusted or trusted URL; anything that is not http(s) renders as plain text. */
    href: string;
    children?: ReactNode;
    className?: string;
    /** Tooltip; defaults to the target URL so users can see where a link goes. */
    title?: string;
}

/**
 * A link that opens in the system browser. The URL is validated; invalid URLs render the label as
 * plain text, never as a clickable element.
 */
export function ExternalLink({ href, children, className, title }: ExternalLinkProps) {
    const safe = safeLinkUrl(href);
    if (!safe) return <span className={className}>{children ?? href}</span>;
    const open = (event: MouseEvent<HTMLAnchorElement>) => {
        event.preventDefault();
        event.stopPropagation();
        void openExternal(safe);
    };
    return (
        <a
            href={safe}
            onClick={open}
            onAuxClick={open}
            rel="noopener noreferrer nofollow"
            referrerPolicy="no-referrer"
            title={title ?? safe}
            draggable={false}
            className={cn('umh-link', className)}
        >
            {children ?? safe}
        </a>
    );
}
