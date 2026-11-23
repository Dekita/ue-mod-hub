import { Slot } from 'radix-ui';
import type { ComponentProps, ComponentType, ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { Spinner } from './Spinner';

export type IconComponent = ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>;

// ─────────────────────────────── BlockButton ───────────────────────────────

export type BlockVariant = 'default' | 'accent' | 'primary' | 'danger' | 'ghost';
/** lg: the big launch block · md: page actions · sm: toolbars · xs: compact rows. */
export type BlockSize = 'lg' | 'md' | 'sm' | 'xs';

const BLOCK_VARIANTS: Record<BlockVariant, string> = {
    default: '',
    accent: 'umh-blk-accent',
    primary: 'umh-blk-primary',
    danger: 'umh-blk-danger',
    ghost: 'umh-blk-ghost',
};
const BLOCK_SIZES: Record<BlockSize, string> = { lg: 'umh-blk-lg', md: '', sm: 'umh-blk-sm', xs: 'umh-blk-xs' };

export const blockClasses = (variant: BlockVariant = 'default', size: BlockSize = 'md', className?: string) =>
    cn('umh-blk', BLOCK_VARIANTS[variant], BLOCK_SIZES[size], className);

export interface BlockButtonProps extends Omit<ComponentProps<'button'>, 'title'> {
    /** Bold first line. */
    title: ReactNode;
    /** Short, playful second line ("With Installed Mods!"). */
    subtitle?: ReactNode;
    variant?: BlockVariant;
    size?: BlockSize;
    /** Shows a spinner beside the title, disables the button and sets aria-busy. */
    loading?: boolean;
    /** Render the child element (e.g. a router Link) with block styles; title/subtitle are ignored. */
    asChild?: boolean;
}

/**
 * The chunky, pressable block button with a ledge. The primary action of a screen is
 * `variant="accent"`; toolbars use `size="sm"` with a title only.
 *
 *   <BlockButton variant="accent" size="lg" title="Launch Stellar Blade" subtitle="With Installed Mods!" />
 */
export function BlockButton({
    title,
    subtitle,
    variant = 'default',
    size = 'md',
    loading = false,
    asChild = false,
    className,
    disabled,
    type,
    children,
    ...rest
}: BlockButtonProps) {
    const classes = blockClasses(variant, size, className);
    if (asChild) {
        return (
            <Slot.Root className={classes} {...rest}>
                {children}
            </Slot.Root>
        );
    }
    return (
        <button type={type ?? 'button'} className={classes} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
            <span className="umh-blk-title inline-flex items-center gap-2">
                {loading ? <Spinner size="sm" /> : null}
                {title}
            </span>
            {subtitle ? <span className="umh-blk-sub">{subtitle}</span> : null}
            {children}
        </button>
    );
}

// ───────────────────────────────── Button ─────────────────────────────────
// The older single-line API, rendered in the block language so pages keep compiling.

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'outline' | 'danger' | 'success' | 'accent' | 'link';
export type ButtonSize = 'sm' | 'md' | 'lg';

const TO_BLOCK: Record<Exclude<ButtonVariant, 'link'>, BlockVariant> = {
    primary: 'primary',
    secondary: 'default',
    outline: 'default',
    ghost: 'ghost',
    danger: 'danger',
    success: 'accent',
    accent: 'accent',
};
const TO_BLOCK_SIZE: Record<ButtonSize, BlockSize> = { sm: 'xs', md: 'sm', lg: 'md' };

export const buttonClasses = (variant: ButtonVariant = 'secondary', size: ButtonSize = 'md', className?: string) =>
    variant === 'link'
        ? cn(
              'inline-flex items-center gap-1 font-semibold text-acc-text underline-offset-2 transition-colors duration-150 hover:underline',
              'disabled:pointer-events-none disabled:opacity-50',
              className,
          )
        : blockClasses(TO_BLOCK[variant], TO_BLOCK_SIZE[size], cn('umh-blk-row whitespace-nowrap', className));

export interface ButtonProps extends ComponentProps<'button'> {
    variant?: ButtonVariant;
    size?: ButtonSize;
    /** Shows a spinner, disables the button and sets aria-busy. */
    loading?: boolean;
    /**
     * Icon component. Only drawn when the button has no text: labels stand on their own in this
     * design (no icon in front of every label).
     */
    icon?: IconComponent;
    /** Icon after the label; for carets and "opens elsewhere" arrows only. */
    iconRight?: IconComponent;
    /** Render the child element (e.g. a router Link) with button styles. */
    asChild?: boolean;
    children?: ReactNode;
}

const ICON_SIZES: Record<ButtonSize, string> = { sm: 'size-4', md: 'size-[18px]', lg: 'size-5' };

/** Single-line block button. Prefer BlockButton for anything that deserves a subtitle. */
export function Button({
    variant = 'secondary',
    size = 'md',
    loading = false,
    icon: Icon,
    iconRight: IconRight,
    asChild = false,
    className,
    disabled,
    children,
    type,
    ...rest
}: ButtonProps) {
    const classes = buttonClasses(variant, size, className);
    if (asChild) {
        return (
            <Slot.Root className={classes} {...rest}>
                {children}
            </Slot.Root>
        );
    }
    const hasLabel = children !== undefined && children !== null && children !== false && children !== '';
    const label = variant === 'link' ? children : <span className="umh-blk-title">{children}</span>;
    return (
        <button type={type ?? 'button'} className={classes} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
            {loading ? <Spinner size="sm" /> : !hasLabel && Icon ? <Icon className={ICON_SIZES[size]} aria-hidden /> : null}
            {hasLabel ? label : null}
            {IconRight && !loading ? <IconRight className={cn(ICON_SIZES[size], 'opacity-80')} aria-hidden /> : null}
        </button>
    );
}
