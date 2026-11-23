import { Slider as SliderPrimitive } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

export interface SliderProps extends Omit<ComponentProps<typeof SliderPrimitive.Root>, 'value' | 'defaultValue' | 'onValueChange' | 'onValueCommit'> {
    value: number;
    onValueChange?: (value: number) => void;
    /** Fires when the user releases the thumb / finishes a key press. Use for persisting. */
    onValueCommit?: (value: number) => void;
    /** Accessible name for the thumb. */
    label: string;
    /** Human readable value for screen readers, e.g. "40%". */
    valueText?: string;
}

export function Slider({ value, onValueChange, onValueCommit, label, valueText, className, ...rest }: SliderProps) {
    return (
        <SliderPrimitive.Root
            value={[value]}
            onValueChange={(v) => onValueChange?.(v[0] ?? 0)}
            onValueCommit={(v) => onValueCommit?.(v[0] ?? 0)}
            className={cn('relative flex h-5 w-full touch-none select-none items-center data-[disabled]:opacity-50', className)}
            {...rest}
        >
            <SliderPrimitive.Track className="relative h-1.5 grow overflow-hidden rounded-full bg-surface-3">
                <SliderPrimitive.Range className="absolute h-full bg-primary" />
            </SliderPrimitive.Track>
            <SliderPrimitive.Thumb
                aria-label={label}
                aria-valuetext={valueText}
                className="block size-4 rounded-full border-2 border-primary bg-fg shadow-md transition-transform hover:scale-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
            />
        </SliderPrimitive.Root>
    );
}
