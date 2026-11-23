import { ScrollArea as ScrollPrimitive } from 'radix-ui';
import type { ComponentProps, Ref } from 'react';
import { cn } from '@/lib/cn';

export interface ScrollAreaProps extends ComponentProps<typeof ScrollPrimitive.Root> {
    /** Ref to the scrolling viewport element (for scroll position / virtualisation). */
    viewportRef?: Ref<HTMLDivElement>;
    viewportClassName?: string;
    orientation?: 'vertical' | 'horizontal' | 'both';
}

/** Scroll container with the original's chunky scrollbar (edge-coloured track, rimmed thumb). */
export function ScrollArea({ className, viewportClassName, viewportRef, orientation = 'vertical', children, ...rest }: ScrollAreaProps) {
    return (
        <ScrollPrimitive.Root type="auto" className={cn('relative overflow-hidden', className)} {...rest}>
            <ScrollPrimitive.Viewport ref={viewportRef} className={cn('size-full rounded-[inherit] [&>div]:!block', viewportClassName)}>
                {children}
            </ScrollPrimitive.Viewport>
            {orientation !== 'horizontal' ? <Bar orientation="vertical" /> : null}
            {orientation !== 'vertical' ? <Bar orientation="horizontal" /> : null}
            <ScrollPrimitive.Corner className="bg-edge" />
        </ScrollPrimitive.Root>
    );
}

function Bar({ orientation }: { orientation: 'vertical' | 'horizontal' }) {
    return (
        <ScrollPrimitive.Scrollbar orientation={orientation} className={cn('flex touch-none bg-edge select-none', orientation === 'vertical' ? 'h-full w-3.5' : 'h-3.5 flex-col')}>
            <ScrollPrimitive.Thumb className="relative flex-1 rounded-[6px] border-3 border-edge bg-panel transition-colors duration-150 hover:bg-card" />
        </ScrollPrimitive.Scrollbar>
    );
}
