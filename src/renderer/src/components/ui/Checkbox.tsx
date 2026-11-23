import { Checkbox as CheckboxPrimitive } from 'radix-ui';
import { Check, Minus } from 'lucide-react';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

export type CheckboxProps = Omit<ComponentProps<typeof CheckboxPrimitive.Root>, 'children'>;

export function Checkbox({ className, checked, ...rest }: CheckboxProps) {
    return (
        <CheckboxPrimitive.Root
            checked={checked}
            className={cn(
                'inline-flex size-4 shrink-0 items-center justify-center rounded border border-line-strong bg-surface-0/60 transition-colors',
                'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
                'data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-on-primary',
                'data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary data-[state=indeterminate]:text-on-primary',
                'disabled:cursor-not-allowed disabled:opacity-50',
                className,
            )}
            {...rest}
        >
            <CheckboxPrimitive.Indicator>
                {checked === 'indeterminate' ? <Minus className="size-3" strokeWidth={3} /> : <Check className="size-3" strokeWidth={3} />}
            </CheckboxPrimitive.Indicator>
        </CheckboxPrimitive.Root>
    );
}
