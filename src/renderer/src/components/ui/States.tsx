import { AlertOctagon, RotateCw } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/api';
import { useT } from '@/i18n';
import { Button } from './Button';
import type { IconComponent } from './Button';

export function Skeleton({ className, ...rest }: ComponentProps<'div'>) {
    return <div aria-hidden className={cn('animate-pulse rounded-md bg-surface-3/70 motion-reduce:animate-none', className)} {...rest} />;
}

export interface EmptyStateProps {
    icon?: IconComponent;
    title: ReactNode;
    description?: ReactNode;
    /** Buttons. */
    action?: ReactNode;
    /** Artwork instead of an icon. */
    media?: ReactNode;
    size?: 'sm' | 'md';
    className?: string;
}

export function EmptyState({ icon: Icon, title, description, action, media, size = 'md', className }: EmptyStateProps) {
    return (
        <div className={cn('flex flex-col items-center justify-center text-center', size === 'md' ? 'gap-3 px-6 py-12' : 'gap-2 px-4 py-6', className)}>
            {media}
            {Icon && !media ? (
                <div className={cn('flex items-center justify-center rounded-2xl border border-line bg-surface-2 text-fg-muted', size === 'md' ? 'size-12' : 'size-9')}>
                    <Icon className={size === 'md' ? 'size-6' : 'size-4'} aria-hidden />
                </div>
            ) : null}
            <div className="max-w-md">
                <h3 className={cn('font-semibold text-fg', size === 'md' ? 'text-lg' : 'text-sm')}>{title}</h3>
                {description ? <p className={cn('mt-1 text-fg-muted', size === 'md' ? 'text-sm' : 'text-xs')}>{description}</p> : null}
            </div>
            {action ? <div className="mt-1 flex flex-wrap items-center justify-center gap-2">{action}</div> : null}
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
        <div role="alert" className={cn('flex flex-col items-center justify-center text-center', size === 'md' ? 'gap-3 px-6 py-12' : 'gap-2 px-4 py-6', className)}>
            <div className={cn('flex items-center justify-center rounded-2xl border border-danger/40 bg-danger/15 text-danger-ink', size === 'md' ? 'size-12' : 'size-9')}>
                <AlertOctagon className={size === 'md' ? 'size-6' : 'size-4'} aria-hidden />
            </div>
            <div className="max-w-md">
                <h3 className={cn('font-semibold text-fg', size === 'md' ? 'text-lg' : 'text-sm')}>{title ?? t('errors.loadFailed')}</h3>
                {error !== undefined ? <p className="mt-1 text-sm break-words text-fg-muted selectable">{errorMessage(error)}</p> : null}
            </div>
            {onRetry ? (
                <Button icon={RotateCw} onClick={onRetry} loading={retrying} size={size === 'md' ? 'md' : 'sm'}>
                    {t('common.retry')}
                </Button>
            ) : null}
        </div>
    );
}

export function Kbd({ className, ...rest }: ComponentProps<'kbd'>) {
    return (
        <kbd
            className={cn(
                'inline-flex h-5 min-w-5 items-center justify-center rounded border border-b-2 border-line-strong bg-surface-2 px-1 font-sans text-2xs font-medium text-fg-muted',
                className,
            )}
            {...rest}
        />
    );
}
