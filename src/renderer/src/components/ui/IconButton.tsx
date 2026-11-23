import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';
import type { IconComponent } from './Button';
import { Spinner } from './Spinner';
import { Tooltip } from './Tooltip';

export interface IconButtonProps extends Omit<ComponentProps<'button'>, 'children'> {
    icon: IconComponent;
    /** Accessible name; also shown as a tooltip unless `tooltip={false}` (the control has no text). */
    label: string;
    /** ghost: bare icon (window/row controls) · secondary/primary/danger: a small square block. */
    variant?: 'ghost' | 'secondary' | 'primary' | 'danger';
    size?: 'xs' | 'sm' | 'md' | 'lg';
    tooltip?: boolean;
    tooltipSide?: 'top' | 'right' | 'bottom' | 'left';
    loading?: boolean;
    /** Pressed state for toggle buttons. */
    pressed?: boolean;
}

const BLOCK = { secondary: '', primary: 'umh-blk-primary', danger: 'umh-blk-danger' } as const;
const SIZES = { xs: 'size-7', sm: 'size-8', md: 'size-9', lg: 'size-11' } as const;
const ICONS = { xs: 'size-4', sm: 'size-4', md: 'size-[18px]', lg: 'size-5' } as const;

/** A control that has no text: square, chunky when it is a block, bare when ghost. */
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
                'inline-flex shrink-0 items-center justify-center',
                variant === 'ghost'
                    ? 'rounded-md text-muted transition-colors duration-150 hover:bg-edge/70 hover:text-heading active:translate-y-px disabled:pointer-events-none disabled:opacity-45'
                    : cn('umh-blk umh-blk-xs umh-blk-square', BLOCK[variant]),
                SIZES[size],
                pressed && 'bg-edge text-heading',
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

export interface CloseButtonProps extends Omit<ComponentProps<'button'>, 'children'> {
    label: string;
}

/** The modal's square, white-bordered ✕. */
export function CloseButton({ label, className, type, ...rest }: CloseButtonProps) {
    return (
        <button
            type={type ?? 'button'}
            aria-label={label}
            className={cn(
                'grid size-9 shrink-0 place-items-center rounded-[5px] border-3 border-heading text-heading transition-[transform,background-color,opacity] duration-150',
                'opacity-85 hover:bg-heading/10 hover:opacity-100 active:translate-y-px',
                className,
            )}
            {...rest}
        >
            <svg viewBox="0 0 14 14" className="size-3.5" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="square" aria-hidden>
                <path d="M2.5 2.5l9 9M11.5 2.5l-9 9" />
            </svg>
        </button>
    );
}
