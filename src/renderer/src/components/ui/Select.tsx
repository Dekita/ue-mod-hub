import { Select as SelectPrimitive } from 'radix-ui';
import { Check } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { Caret } from './Caret';
import { fieldClasses } from './Input';
import { menuContentClasses, menuItemClasses } from './DropdownMenu';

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

/** Inset field with the chunky caret; opens the chunky menu. */
export function Select<V extends string = string>({ value, onValueChange, options, placeholder, disabled, size = 'md', id, className, ...aria }: SelectProps<V>) {
    return (
        <SelectPrimitive.Root value={value} onValueChange={(v) => onValueChange(v as V)} disabled={disabled}>
            <SelectPrimitive.Trigger
                id={id}
                aria-label={aria['aria-label']}
                className={cn(
                    fieldClasses,
                    'inline-flex cursor-pointer items-center justify-between gap-2 text-left data-[placeholder]:text-muted data-[state=open]:border-acc-text',
                    size === 'sm' ? 'h-9 px-3 text-sm' : 'h-11 px-3.5 text-base',
                    // Full width unless the caller sets a width.
                    /(^|\s)(w-|min-w-|max-w-|flex-1)/.test(className ?? '') ? null : 'w-full',
                    className,
                )}
            >
                <span className="truncate">
                    <SelectPrimitive.Value placeholder={placeholder} />
                </span>
                <SelectPrimitive.Icon className="text-muted">
                    <Caret />
                </SelectPrimitive.Icon>
            </SelectPrimitive.Trigger>
            <SelectPrimitive.Portal>
                <SelectPrimitive.Content
                    position="popper"
                    sideOffset={6}
                    collisionPadding={8}
                    className={cn(menuContentClasses, 'max-h-[min(360px,var(--radix-select-content-available-height))] min-w-[var(--radix-select-trigger-width)] overflow-hidden p-0')}
                >
                    <SelectPrimitive.Viewport className="p-1">
                        {options.map((option) => (
                            <SelectPrimitive.Item key={option.value} value={option.value} disabled={option.disabled} className={cn(menuItemClasses, 'pr-3 pl-8')}>
                                <SelectPrimitive.ItemIndicator className="absolute left-2.5 inline-flex">
                                    <Check className="size-4 text-acc-text" strokeWidth={3} aria-hidden />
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
