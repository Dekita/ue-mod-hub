/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/ui/Slider.tsx
* 
* Slider control on Radix that reports live changes and a final committed value.
* 
*/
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

/** Inset track with a pri-hi fill and the original's tall, narrow handle. */
export function Slider({ value, onValueChange, onValueCommit, label, valueText, className, ...rest }: SliderProps) {
    return (
        <SliderPrimitive.Root
            value={[value]}
            onValueChange={(v) => onValueChange?.(v[0] ?? 0)}
            onValueCommit={(v) => onValueCommit?.(v[0] ?? 0)}
            className={cn('relative flex h-8 w-full touch-none items-center select-none data-[disabled]:opacity-50', className)}
            {...rest}
        >
            <SliderPrimitive.Track className="relative h-3.5 grow overflow-hidden rounded-[5px] border-3 border-edge bg-inset">
                <SliderPrimitive.Range className="absolute h-full bg-pri-hi" />
            </SliderPrimitive.Track>
            <SliderPrimitive.Thumb
                aria-label={label}
                aria-valuetext={valueText}
                className="block h-7 w-3 cursor-grab rounded-[4px] border-3 border-edge2 bg-heading shadow-[0_2px_0_var(--c-edge2)] transition-transform duration-150 hover:scale-y-110 active:cursor-grabbing"
            />
        </SliderPrimitive.Root>
    );
}
