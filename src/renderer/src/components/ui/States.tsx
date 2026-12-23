/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/ui/States.tsx
* 
* Loading skeleton, empty state and error state placeholders for screens and lists.
* 
*/
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/api';
import { useI18n } from '@/i18n';
import { BlockButton } from './Button';

/** A loading placeholder in the card colour. */
export function Skeleton({ className, ...rest }: ComponentProps<'div'>) {
    return <div aria-hidden className={cn('animate-pulse rounded-lg bg-edge/80 motion-reduce:animate-none', className)} {...rest} />;
}

export interface EmptyStateProps {
    title: ReactNode;
    description?: ReactNode;
    /** Block buttons, at least 220px wide: `md` (two-line) in a page-sized state, `sm` in a small one. */
    action?: ReactNode;
    /** Artwork above the text (e.g. GameArt in a FrameBox). */
    media?: ReactNode;
    size?: 'sm' | 'md';
    className?: string;
}

/** "Nothing here yet" — a heavy line, a friendly muted line, and a block button. */
export function EmptyState({ title, description, action, media, size = 'md', className }: EmptyStateProps) {
    return (
        <div className={cn('flex flex-col items-center justify-center text-center', size === 'md' ? 'gap-4 px-6 py-14' : 'gap-2.5 px-4 py-6', className)}>
            {media}
            <div className="max-w-md">
                <h3 className={cn('font-extrabold text-heading', size === 'md' ? 'text-xl' : 'text-lg')}>{title}</h3>
                {description ? <p className={cn('mt-1 text-muted', size === 'md' ? 'text-base' : 'text-sm')}>{description}</p> : null}
            </div>
            {action ? <div className="mt-1 flex flex-wrap items-center justify-center gap-3 [&_.umh-blk]:min-w-[220px]">{action}</div> : null}
        </div>
    );
}

export interface ErrorStateProps {
    title?: ReactNode;
    /** The thrown value; its message is shown. */
    error?: unknown;
    onRetry?: () => void;
    retrying?: boolean;
    size?: 'sm' | 'md';
    className?: string;
}

export function ErrorState({ title, error, onRetry, retrying, size = 'md', className }: ErrorStateProps) {
    const { t } = useI18n();
    return (
        <div role="alert" className={cn('flex flex-col items-center justify-center text-center', size === 'md' ? 'gap-4 px-6 py-14' : 'gap-2.5 px-4 py-6', className)}>
            <div className="max-w-md">
                <h3 className={cn('font-extrabold text-heading', size === 'md' ? 'text-xl' : 'text-lg')}>{title ?? t('errors.loadFailed')}</h3>
                {error !== undefined ? <p className="selectable mt-1 text-sm break-words text-danger-ink">{errorMessage(error)}</p> : null}
            </div>
            {onRetry ? <BlockButton size="sm" title={t('common.retry')} onClick={onRetry} loading={retrying} /> : null}
        </div>
    );
}
