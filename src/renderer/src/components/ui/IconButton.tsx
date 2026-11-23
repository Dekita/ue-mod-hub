import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';
import type { IconComponent } from './Button';
import { Spinner } from './Spinner';
import { Tooltip } from './Tooltip';

export interface IconButtonProps extends Omit<ComponentProps<'button'>, 'children'> {
    icon: IconComponent;
    /** Accessible name; also shown as tooltip unless `tooltip={false}`. */
    label: string;
    variant?: 'ghost' | 'secondary' | 'primary' | 'danger';
    size?: 'xs' | 'sm' | 'md' | 'lg';
    tooltip?: boolean;
    tooltipSide?: 'top' | 'right' | 'bottom' | 'left';
    loading?: boolean;
    /** Pressed state for toggle buttons. */
    pressed?: boolean;
}

const VARIANTS = {
    ghost: 'text-fg-muted hover:text-fg hover:bg-surface-3',
    secondary: 'bg-surface-3 text-fg border border-line hover:bg-[color-mix(in_oklab,var(--c-surface-3),var(--c-fg)_8%)]',
    primary: 'bg-primary text-on-primary hover:bg-primary-strong',
    danger: 'text-danger-ink hover:bg-danger hover:text-on-danger',
} as const;

const SIZES = { xs: 'size-6 rounded', sm: 'size-7 rounded-md', md: 'size-8 rounded-md', lg: 'size-10 rounded-lg' } as const;
const ICONS = { xs: 'size-3.5', sm: 'size-4', md: 'size-4', lg: 'size-5' } as const;

export function IconButton({
    icon: Icon,
    label,
    variant = 'ghost',
    size = 'md',
    tooltip = true,
    tooltipSide,
    loading,
    pressed,
    className,
    disabled,
    type,
    ...rest
}: IconButtonProps) {
    const button = (
        <button
            type={type ?? 'button'}
            aria-label={label}
            aria-pressed={pressed}
            aria-busy={loading || undefined}
            disabled={disabled || loading}
            className={cn(
                'inline-flex shrink-0 items-center justify-center transition-colors duration-100',
                'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
                'disabled:pointer-events-none disabled:opacity-45',
                VARIANTS[variant],
                SIZES[size],
                pressed && 'bg-surface-3 text-fg',
                className,
            )}
            {...rest}
        >
            {loading ? <Spinner size="sm" /> : <Icon className={ICONS[size]} aria-hidden />}
        </button>
    );
    return tooltip ? (
        <Tooltip content={label} side={tooltipSide}>
            {button}
        </Tooltip>
    ) : (
        button
    );
}
