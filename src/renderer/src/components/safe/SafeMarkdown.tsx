import { memo } from 'react';
import Markdown from 'react-markdown';
import type { Components } from 'react-markdown';
import { cn } from '@/lib/cn';
import { safeImageUrl, safeLinkUrl } from '@/lib/safe-url';
import { ExternalLink } from './ExternalLink';

export interface SafeMarkdownProps {
    /** Markdown text; may be UNTRUSTED. Raw HTML inside it is dropped. */
    source: string | null | undefined;
    className?: string;
}

const components: Components = {
    a: ({ href, children }) => (href && safeLinkUrl(href) ? <ExternalLink href={href}>{children}</ExternalLink> : <span>{children}</span>),
    img: ({ src, alt }) => {
        const safe = typeof src === 'string' ? safeImageUrl(src) : null;
        if (!safe) return null;
        return <img src={safe} alt={alt ?? ''} loading="lazy" decoding="async" referrerPolicy="no-referrer" draggable={false} className="max-w-full" />;
    },
};

/** Only keep http(s) links/images; everything else becomes an empty URL (and then plain text). */
function urlTransform(url: string): string {
    return safeLinkUrl(url) ?? '';
}

/** Markdown renderer for untrusted text: no raw HTML, same link/image rules as SafeBBCode. */
export const SafeMarkdown = memo(function SafeMarkdown({ source, className }: SafeMarkdownProps) {
    return (
        <div className={cn('prose-umh', className)}>
            <Markdown skipHtml urlTransform={urlTransform} components={components}>
                {source ?? ''}
            </Markdown>
        </div>
    );
});
