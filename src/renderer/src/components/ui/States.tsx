import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/api';
import { useT } from '@/i18n';
import { BlockButton } from './Button';
import type { IconComponent } from './Button';

/** A loading placeholder in the card colour. */
export function Skeleton({ className, ...rest }: ComponentProps<'div'>) {
    return <div aria-hidden className={cn('animate-pulse rounded-lg bg-edge/80 motion-reduce:animate-none', className)} {...rest} />;
}

export interface EmptyStateProps {
    /** @deprecated Ignored: empty states are plain text plus a button. */
    icon?: IconComponent;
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
    const t = useT();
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

export function Kbd({ className, ...rest }: ComponentProps<'kbd'>) {
    return (
        <kbd
            className={cn(
                'inline-flex h-6 min-w-6 items-center justify-center rounded-[5px] border-2 border-b-4 border-edge bg-card px-1.5 font-sans text-xs font-bold text-text',
                className,
            )}
            {...rest}
        />
    );
}
