import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';
import type { IconComponent } from './Button';

export type Tone = 'neutral' | 'primary' | 'secondary' | 'info' | 'success' | 'warning' | 'danger';

const TONES: Record<Tone, string> = {
    neutral: 'bg-surface-3 text-fg-muted border-line',
    primary: 'bg-primary/15 text-primary-ink border-primary/30',
    secondary: 'bg-secondary/15 text-secondary-ink border-secondary/30',
    info: 'bg-info/15 text-info-ink border-info/30',
    success: 'bg-success/15 text-success-ink border-success/30',
    warning: 'bg-warning/15 text-warning-ink border-warning/30',
    danger: 'bg-danger/15 text-danger-ink border-danger/35',
};

export interface BadgeProps extends ComponentProps<'span'> {
    tone?: Tone;
    icon?: IconComponent;
    /** Small dot instead of an icon. */
    dot?: boolean;
    size?: 'sm' | 'md';
}

export function Badge({ tone = 'neutral', icon: Icon, dot, size = 'sm', className, children, ...rest }: BadgeProps) {
    return (
        <span
            className={cn(
                'inline-flex shrink-0 items-center gap-1 rounded-full border font-medium whitespace-nowrap',
                size === 'sm' ? 'h-5 px-2 text-2xs' : 'h-6 px-2.5 text-xs',
                TONES[tone],
                className,
            )}
            {...rest}
        >
            {dot ? <span className="size-1.5 rounded-full bg-current" aria-hidden /> : null}
            {Icon ? <Icon className="size-3" aria-hidden /> : null}
            {children}
        </span>
    );
}
