import { Switch as SwitchPrimitive } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

export interface SwitchProps extends Omit<ComponentProps<typeof SwitchPrimitive.Root>, 'children'> {
    size?: 'sm' | 'md';
}

export function Switch({ size = 'md', className, ...rest }: SwitchProps) {
    return (
        <SwitchPrimitive.Root
            className={cn(
                'peer relative inline-flex shrink-0 cursor-pointer items-center rounded-full border border-line-strong bg-surface-3 transition-colors',
                'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
                'data-[state=checked]:border-primary data-[state=checked]:bg-primary disabled:cursor-not-allowed disabled:opacity-50',
                size === 'sm' ? 'h-4 w-7' : 'h-5 w-9',
                className,
            )}
            {...rest}
        >
            <SwitchPrimitive.Thumb
                className={cn(
                    'pointer-events-none block rounded-full bg-fg-muted shadow-sm transition-transform duration-150',
                    'data-[state=checked]:bg-on-primary',
                    size === 'sm'
                        ? 'size-3 translate-x-0.5 data-[state=checked]:translate-x-3.5'
                        : 'size-3.5 translate-x-[3px] data-[state=checked]:translate-x-[18px]',
                )}
            />
        </SwitchPrimitive.Root>
    );
}
