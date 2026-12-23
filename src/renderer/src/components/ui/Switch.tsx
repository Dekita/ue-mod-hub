/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/ui/Switch.tsx
* 
* Chunky toggle switch on Radix with small and medium sizes.
* 
*/
import { Switch as SwitchPrimitive } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

export interface SwitchProps extends Omit<ComponentProps<typeof SwitchPrimitive.Root>, 'children'> {
    size?: 'sm' | 'md';
}

/** The mockup's chunky toggle: inset track with a 3px edge, accent track + white knob when on. */
export function Switch({ size = 'md', className, ...rest }: SwitchProps) {
    return (
        <SwitchPrimitive.Root
            className={cn(
                'peer relative inline-flex shrink-0 cursor-pointer items-center rounded-full border-3 border-edge bg-inset transition-colors duration-150',
                'data-[state=checked]:border-acc-lo data-[state=checked]:bg-acc disabled:cursor-not-allowed disabled:opacity-50',
                size === 'sm' ? 'h-6 w-11' : 'h-[30px] w-[54px]',
                className,
            )}
            {...rest}
        >
            <SwitchPrimitive.Thumb
                className={cn(
                    'pointer-events-none block rounded-full bg-muted transition-[transform,background-color] duration-150 ease-out',
                    'data-[state=checked]:bg-white',
                    size === 'sm' ? 'size-4 translate-x-[1px] data-[state=checked]:translate-x-[21px]' : 'size-5 translate-x-[2px] data-[state=checked]:translate-x-[26px]',
                )}
            />
        </SwitchPrimitive.Root>
    );
}
