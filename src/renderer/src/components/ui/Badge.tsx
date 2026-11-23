import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';
import type { IconComponent } from './Button';

export type Tone = 'neutral' | 'primary' | 'secondary' | 'info' | 'success' | 'warning' | 'danger';

const TEXT: Record<Tone, string> = {
    neutral: 'text-muted',
    primary: 'text-acc-text',
    secondary: 'text-acc-text',
    info: 'text-info-ink',
    success: 'text-success-ink',
    warning: 'text-warning-ink',
    danger: 'text-danger-ink',
};

const FLAG: Record<Tone, string> = {
    neutral: 'bg-edge text-text',
    primary: 'bg-pri text-on-pri',
    secondary: 'bg-acc-lo text-acc-text',
    info: 'bg-info text-on-info',
    success: 'bg-success text-on-success',
    warning: 'bg-warning text-on-warning',
    danger: 'bg-danger text-on-danger',
};

export interface BadgeProps extends ComponentProps<'span'> {
    tone?: Tone;
    /** text: plain bold coloured text (default) · flag: a square-ish strip, for labels on art or cards. */
    variant?: 'text' | 'flag';
    /** @deprecated Ignored: labels carry no decorative icons in this design. */
    icon?: IconComponent;
    /** @deprecated Ignored. */
    dot?: boolean;
    size?: 'sm' | 'md';
}

/** A short status label: "Installed · v1.4", "Update available". Never a pill. */
export function Badge({ tone = 'neutral', variant = 'text', icon: _icon, dot: _dot, size = 'sm', className, children, ...rest }: BadgeProps) {
    return (
        <span
            className={cn(
                'inline-flex shrink-0 items-center font-bold whitespace-nowrap',
                size === 'sm' ? 'text-xs' : 'text-sm',
                variant === 'flag' ? cn('rounded-[4px] px-2 py-0.5', FLAG[tone]) : TEXT[tone],
                className,
            )}
            {...rest}
        >
            {children}
        </span>
    );
}
