/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/ui/IconButton.tsx
* 
* Icon-only button with an accessible label, tooltip and busy state, plus a close button.
* 
*/
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/cn';
import type { IconComponent } from './Button';
import { CrossIcon } from './Icons';
import { Spinner } from './Spinner';
import { Tooltip } from './Tooltip';

export interface IconButtonProps extends Omit<ComponentProps<'button'>, 'children'> {
    icon: IconComponent;
    /** Accessible name; also the tooltip's bold title unless `tooltip={false}` (the control has no text). */
    label: string;
    /** ghost: bare icon (window/row controls) · secondary/primary/danger: a square block. */
    variant?: 'ghost' | 'secondary' | 'primary' | 'danger';
    /**
     * xs: 28px, inside a field (clear, show password) · sm: 34px (beside xs blocks and sm fields) ·
     * md: 46px for blocks (beside sm blocks and md fields), 36px for ghost (same as the dialog ✕).
     */
    size?: 'xs' | 'sm' | 'md';
    /** true (default): the label as the tooltip · a hint: the label as its title, then the hint · false: none. */
    tooltip?: boolean | ReactNode;
    tooltipSide?: 'top' | 'right' | 'bottom' | 'left';
    loading?: boolean;
    /** Pressed state for toggle buttons. */
    pressed?: boolean;
}

const BLOCK = { secondary: '', primary: 'umh-blk-primary', danger: 'umh-blk-danger' } as const;
const GHOST_SIZES = { xs: 'size-7', sm: 'size-[34px]', md: 'size-9' } as const;
const BLOCK_SIZES = { xs: 'umh-blk-xs size-7', sm: 'umh-blk-xs', md: 'umh-blk-sm' } as const;
const ICONS = { xs: 'size-4', sm: 'size-4', md: 'size-[18px]' } as const;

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
                    ? cn(
                          'rounded-md text-muted transition-colors duration-150 hover:bg-edge/70 hover:text-heading active:translate-y-px disabled:pointer-events-none disabled:opacity-45',
                          GHOST_SIZES[size],
                      )
                    : cn('umh-blk umh-blk-square', BLOCK_SIZES[size], BLOCK[variant]),
                pressed && 'bg-edge text-heading',
                className,
            )}
            {...rest}
        >
            {loading ? <Spinner size="sm" /> : <Icon className={ICONS[size]} aria-hidden />}
        </button>
    );
    if (tooltip === false) return button;
    return tooltip === true || tooltip === undefined || tooltip === null ? (
        <Tooltip content={label} side={tooltipSide}>
            {button}
        </Tooltip>
    ) : (
        <Tooltip title={label} content={tooltip} side={tooltipSide}>
            {button}
        </Tooltip>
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
            <CrossIcon />
        </button>
    );
}
