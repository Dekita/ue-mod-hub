/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/ui/Checkbox.tsx
* 
* Chunky square checkbox built on Radix with checked and indeterminate states.
* 
*/
import { Checkbox as CheckboxPrimitive } from 'radix-ui';
import { Check, Minus } from 'lucide-react';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

export type CheckboxProps = Omit<ComponentProps<typeof CheckboxPrimitive.Root>, 'children'>;

/** A chunky square tick box: inset well, accent fill when ticked. */
export function Checkbox({ className, checked, ...rest }: CheckboxProps) {
    return (
        <CheckboxPrimitive.Root
            checked={checked}
            className={cn(
                'inline-flex size-[22px] shrink-0 items-center justify-center rounded-[5px] border-3 border-edge bg-inset text-on-acc transition-colors duration-150',
                'hover:border-[color-mix(in_oklab,var(--c-edge),var(--c-muted)_30%)]',
                'data-[state=checked]:border-acc-lo data-[state=checked]:bg-acc',
                'data-[state=indeterminate]:border-acc-lo data-[state=indeterminate]:bg-acc',
                'disabled:cursor-not-allowed disabled:opacity-50',
                className,
            )}
            {...rest}
        >
            <CheckboxPrimitive.Indicator>
                {checked === 'indeterminate' ? <Minus className="size-3.5" strokeWidth={4} /> : <Check className="size-3.5" strokeWidth={4} />}
            </CheckboxPrimitive.Indicator>
        </CheckboxPrimitive.Root>
    );
}
