import { Select as SelectPrimitive } from 'radix-ui';
import { Check, ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface SelectOption<V extends string = string> {
    value: V;
    label: ReactNode;
    disabled?: boolean;
}

export interface SelectProps<V extends string = string> {
    value: V | undefined;
    onValueChange: (value: V) => void;
    options: readonly SelectOption<V>[];
    placeholder?: string;
    disabled?: boolean;
    size?: 'sm' | 'md';
    /** Accessible name when there is no visible <label htmlFor>. */
    'aria-label'?: string;
    id?: string;
    className?: string;
}

export function Select<V extends string = string>({
    value,
    onValueChange,
    options,
    placeholder,
    disabled,
    size = 'md',
    id,
    className,
    ...aria
}: SelectProps<V>) {
    return (
        <SelectPrimitive.Root value={value} onValueChange={(v) => onValueChange(v as V)} disabled={disabled}>
            <SelectPrimitive.Trigger
                id={id}
                aria-label={aria['aria-label']}
                className={cn(
                    'inline-flex min-w-0 items-center justify-between gap-2 rounded-md border border-line bg-surface-0/60 text-left text-fg',
                    'hover:border-line-strong focus-visible:border-focus focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-focus/40',
                    'disabled:cursor-not-allowed disabled:opacity-55 data-[placeholder]:text-fg-subtle',
                    size === 'sm' ? 'h-7 px-2 text-xs' : 'h-8 px-2.5 text-sm',
                    // Full width unless the caller sets a width.
                    !/(^|\s)(w-|min-w-|max-w-|flex-1)/.test(className ?? '') && 'w-full',
                    className,
                )}
            >
                <span className="truncate">
                    <SelectPrimitive.Value placeholder={placeholder} />
                </span>
                <SelectPrimitive.Icon>
                    <ChevronDown className="size-4 text-fg-subtle" aria-hidden />
                </SelectPrimitive.Icon>
            </SelectPrimitive.Trigger>
            <SelectPrimitive.Portal>
                <SelectPrimitive.Content
                    position="popper"
                    sideOffset={4}
                    collisionPadding={8}
                    className="z-[60] max-h-[min(360px,var(--radix-select-content-available-height))] min-w-[var(--radix-select-trigger-width)] animate-fade-in overflow-hidden rounded-lg bg-surface-2 shadow-popover"
                >
                    <SelectPrimitive.Viewport className="p-1">
                        {options.map((option) => (
                            <SelectPrimitive.Item
                                key={option.value}
                                value={option.value}
                                disabled={option.disabled}
                                className={cn(
                                    'relative flex cursor-default select-none items-center gap-2 rounded-md py-1.5 pr-2 pl-7 text-sm text-fg outline-none',
                                    'data-[highlighted]:bg-surface-3 data-[disabled]:opacity-50',
                                )}
                            >
                                <SelectPrimitive.ItemIndicator className="absolute left-2 inline-flex">
                                    <Check className="size-3.5 text-primary-ink" aria-hidden />
                                </SelectPrimitive.ItemIndicator>
                                <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
                            </SelectPrimitive.Item>
                        ))}
                    </SelectPrimitive.Viewport>
                </SelectPrimitive.Content>
            </SelectPrimitive.Portal>
        </SelectPrimitive.Root>
    );
}
