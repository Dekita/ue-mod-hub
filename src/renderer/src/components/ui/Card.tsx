import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface CardProps extends ComponentProps<'div'> {
    /** default: a panel · raised: the card colour (grids of mods/servers) · inset: a dark well. */
    variant?: 'default' | 'raised' | 'inset';
    /** Brightens slightly on hover (clickable cards). */
    interactive?: boolean;
}

const VARIANTS = { default: 'umh-panel', raised: 'umh-card', inset: 'umh-inset' } as const;

/** A chunky surface. Same language as Panel; kept for pages written against the older API. */
export function Card({ variant = 'default', interactive, className, ...rest }: CardProps) {
    return (
        <div
            className={cn(
                VARIANTS[variant],
                interactive && 'transition-[filter,transform] duration-150 hover:brightness-110 active:translate-y-px',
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
    /** @deprecated Ignored: section titles carry no decorative icon in this design. */
    icon?: ReactNode;
}

/** Section title row: heavy h2, optional muted line, actions on the right. */
export function CardHeader({ title, description, actions, icon: _icon, className, ...rest }: CardHeaderProps) {
    return (
        <div className={cn('flex items-start gap-3.5 px-5 pt-[18px] pb-3', className)} {...rest}>
            <div className="min-w-0 flex-1">
                <h2 className="umh-h2">{title}</h2>
                {description ? <p className="mt-0.5 text-sm text-muted">{description}</p> : null}
            </div>
            {actions ? <div className="flex shrink-0 items-center gap-2.5">{actions}</div> : null}
        </div>
    );
}

export function CardBody({ className, ...rest }: ComponentProps<'div'>) {
    return <div className={cn('px-5 pb-[18px]', className)} {...rest} />;
}

export function CardFooter({ className, ...rest }: ComponentProps<'div'>) {
    return <div className={cn('flex items-center justify-end gap-3 border-t-3 border-edge px-3 py-3', className)} {...rest} />;
}
