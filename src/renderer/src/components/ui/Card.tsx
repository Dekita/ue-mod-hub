import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface CardProps extends ComponentProps<'div'> {
    /** Slightly raised variant for nested/hoverable cards. */
    variant?: 'default' | 'raised' | 'inset';
    interactive?: boolean;
}

const VARIANTS = {
    default: 'bg-surface-1 border-line',
    raised: 'bg-surface-2 border-line',
    inset: 'bg-surface-0/50 border-line',
} as const;

export function Card({ variant = 'default', interactive, className, ...rest }: CardProps) {
    return (
        <div
            className={cn(
                'rounded-xl border',
                VARIANTS[variant],
                interactive && 'transition-colors hover:border-line-strong hover:bg-surface-2',
                className,
            )}
            {...rest}
        />
    );
}

export interface CardHeaderProps extends Omit<ComponentProps<'div'>, 'title'> {
    title: ReactNode;
    description?: ReactNode;
    /** Right-aligned actions. */
    actions?: ReactNode;
    icon?: ReactNode;
}

export function CardHeader({ title, description, actions, icon, className, ...rest }: CardHeaderProps) {
    return (
        <div className={cn('flex items-start gap-3 px-4 pt-4 pb-3', className)} {...rest}>
            {icon ? <div className="mt-0.5 shrink-0 text-fg-muted">{icon}</div> : null}
            <div className="min-w-0 flex-1">
                <h3 className="text-base font-semibold text-fg">{title}</h3>
                {description ? <p className="mt-0.5 text-sm text-fg-muted">{description}</p> : null}
            </div>
            {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
        </div>
    );
}

export function CardBody({ className, ...rest }: ComponentProps<'div'>) {
    return <div className={cn('px-4 pb-4', className)} {...rest} />;
}

export function CardFooter({ className, ...rest }: ComponentProps<'div'>) {
    return <div className={cn('flex items-center justify-end gap-2 border-t border-line px-4 py-3', className)} {...rest} />;
}
