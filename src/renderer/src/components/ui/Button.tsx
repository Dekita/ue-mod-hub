import { Slot } from 'radix-ui';
import type { ComponentProps, ComponentType, ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { Spinner } from './Spinner';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'outline' | 'danger' | 'success' | 'link';
export type ButtonSize = 'sm' | 'md' | 'lg';

export type IconComponent = ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>;

const VARIANTS: Record<ButtonVariant, string> = {
    primary: 'bg-primary text-on-primary hover:bg-primary-strong shadow-sm',
    secondary: 'bg-surface-3 text-fg hover:bg-[color-mix(in_oklab,var(--c-surface-3),var(--c-fg)_8%)] border border-line',
    ghost: 'text-fg-muted hover:text-fg hover:bg-surface-3',
    outline: 'border border-line-strong text-fg hover:bg-surface-2',
    danger: 'bg-danger text-on-danger hover:bg-danger-strong shadow-sm',
    success: 'bg-success text-on-success hover:bg-success-strong shadow-sm',
    link: 'text-primary-ink underline-offset-2 hover:underline px-0! h-auto!',
};

const SIZES: Record<ButtonSize, string> = {
    sm: 'h-7 px-2.5 text-xs gap-1.5 rounded-md',
    md: 'h-8 px-3 text-sm gap-2 rounded-md',
    lg: 'h-10 px-4 text-base gap-2 rounded-lg',
};

const ICON_SIZES: Record<ButtonSize, string> = { sm: 'size-3.5', md: 'size-4', lg: 'size-[18px]' };

export const buttonClasses = (variant: ButtonVariant = 'secondary', size: ButtonSize = 'md', className?: string) =>
    cn(
        'relative inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap font-medium transition-colors duration-100',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
        'disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50',
        VARIANTS[variant],
        SIZES[size],
        className,
    );

export interface ButtonProps extends ComponentProps<'button'> {
    variant?: ButtonVariant;
    size?: ButtonSize;
    /** Shows a spinner, disables the button and sets aria-busy. */
    loading?: boolean;
    /** Lucide (or compatible) icon component rendered before the label. */
    icon?: IconComponent;
    /** Icon rendered after the label. */
    iconRight?: IconComponent;
    /** Render the child element (e.g. a router Link) with button styles. */
    asChild?: boolean;
    children?: ReactNode;
}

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
    return (
        <button type={type ?? 'button'} className={classes} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
            {loading ? <Spinner size={size === 'lg' ? 'md' : 'sm'} /> : Icon ? <Icon className={ICON_SIZES[size]} aria-hidden /> : null}
            {children}
            {IconRight && !loading ? <IconRight className={ICON_SIZES[size]} aria-hidden /> : null}
        </button>
    );
}
