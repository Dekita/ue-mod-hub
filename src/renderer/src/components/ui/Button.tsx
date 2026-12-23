/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/ui/Button.tsx
* 
* Block and plain button components with shared variants, sizes, icons and busy state.
* 
*/
import { Slot } from 'radix-ui';
import type { ComponentProps, ComponentType, ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { Spinner } from './Spinner';
import { Tooltip } from './Tooltip';
import type { TooltipSide } from './Tooltip';

export type IconComponent = ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>;

// ─────────────────────────────── BlockButton ───────────────────────────────

export type BlockVariant = 'default' | 'accent' | 'primary' | 'danger' | 'dangerOutline' | 'ghost';
/**
 * One height per size (DESIGN.md › Sizes):
 * lg 78 (the launch block) · md 64 (two-line page/dialog actions) · sm 46 (toolbars, beside fields) · xs 34 (compact rows).
 * Only lg and md have a subtitle; sm and xs are single-line.
 */
export type BlockSize = 'lg' | 'md' | 'sm' | 'xs';
export type TwoLineSize = 'lg' | 'md';
export type OneLineSize = 'sm' | 'xs';

/** `subtitle` only exists on the two-line sizes, so a toolbar block can never grow a second line. */
export type BlockSizing =
    | {
          size?: TwoLineSize;
          /** Short, playful second line ending in "!" ("With Installed Mods!"). */
          subtitle?: ReactNode;
      }
    | { size: OneLineSize; subtitle?: never };

const BLOCK_VARIANTS: Record<BlockVariant, string> = {
    default: '',
    accent: 'umh-blk-accent',
    primary: 'umh-blk-primary',
    danger: 'umh-blk-danger',
    // The plain block with a danger-ink edge and label: destructive, but not the loudest thing on screen.
    dangerOutline: 'border-danger-ink/70 [&_.umh-blk-title]:text-danger-ink',
    ghost: 'umh-blk-ghost',
};
const BLOCK_SIZES: Record<BlockSize, string> = { lg: 'umh-blk-lg', md: '', sm: 'umh-blk-sm', xs: 'umh-blk-xs' };

export const blockClasses = (variant: BlockVariant = 'default', size: BlockSize = 'md', className?: string) =>
    cn('umh-blk', BLOCK_VARIANTS[variant], BLOCK_SIZES[size], className);

export type BlockButtonProps = Omit<ComponentProps<'button'>, 'title'> &
    BlockSizing & {
        /** Bold first line. */
        title: ReactNode;
        variant?: BlockVariant;
        /** Shows a spinner beside the title, disables the button and sets aria-busy. */
        loading?: boolean;
        /** Render the child element (e.g. a router Link) with block styles; title/subtitle are ignored. */
        asChild?: boolean;
        /** Hover/focus hint: what the button does beyond its label (where it leads, what happens next). */
        tooltip?: ReactNode;
        tooltipSide?: TooltipSide;
    };

/**
 * The chunky, pressable block button with a ledge. The primary action of a screen is
 * `variant="accent"`, destructive actions `variant="danger"` (`dangerOutline` when the destructive
 * action sits among everyday ones and must not out-shout them; keep its confirm dialog), everything else `default`
 * (`primary` for a secondary emphasis such as "Find" or "Browse"). Toolbars use `size="sm"`.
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
    tooltip,
    tooltipSide,
    ...rest
}: BlockButtonProps) {
    const classes = blockClasses(variant, size, className);
    if (asChild) {
        return (
            <Tooltip content={tooltip} side={tooltipSide}>
                <Slot.Root className={classes} {...rest}>
                    {children}
                </Slot.Root>
            </Tooltip>
        );
    }
    return (
        <Tooltip content={tooltip} side={tooltipSide}>
            <button type={type ?? 'button'} className={classes} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
                {loading ? (
                    // The spinner sits beside the title, never inside it: the title is a plain block so its box can be trimmed to the letters.
                    <span className="inline-flex max-w-full items-center gap-2">
                        <Spinner size="sm" />
                        <span className="umh-blk-title min-w-0">{title}</span>
                    </span>
                ) : (
                    <span className="umh-blk-title">{title}</span>
                )}
                {subtitle ? <span className="umh-blk-sub">{subtitle}</span> : null}
                {children}
            </button>
        </Tooltip>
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

const buttonClasses = (variant: ButtonVariant = 'secondary', size: ButtonSize = 'md', className?: string) =>
    variant === 'link'
        ? cn(
              // The one text link-button: 13px bold accent text ("Show log", "Use the saved password").
              'inline-flex items-center gap-1 text-sm font-bold text-acc-text underline-offset-2 transition-colors duration-150 hover:underline',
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
    /** Hover/focus hint: what the button does beyond its label. */
    tooltip?: ReactNode;
    tooltipSide?: TooltipSide;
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
    tooltip,
    tooltipSide,
    ...rest
}: ButtonProps) {
    const classes = buttonClasses(variant, size, className);
    if (asChild) {
        return (
            <Tooltip content={tooltip} side={tooltipSide}>
                <Slot.Root className={classes} {...rest}>
                    {children}
                </Slot.Root>
            </Tooltip>
        );
    }
    const hasLabel = children !== undefined && children !== null && children !== false && children !== '';
    const label = variant === 'link' ? children : <span className="umh-blk-title">{children}</span>;
    return (
        <Tooltip content={tooltip} side={tooltipSide}>
            <button type={type ?? 'button'} className={classes} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
                {loading ? <Spinner size="sm" /> : !hasLabel && Icon ? <Icon className={ICON_SIZES[size]} aria-hidden /> : null}
                {hasLabel ? label : null}
                {IconRight && !loading ? <IconRight className={cn(ICON_SIZES[size], 'opacity-80')} aria-hidden /> : null}
            </button>
        </Tooltip>
    );
}
