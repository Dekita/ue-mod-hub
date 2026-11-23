import { ScrollArea as ScrollPrimitive } from 'radix-ui';
import type { ComponentProps, Ref } from 'react';
import { cn } from '@/lib/cn';

export interface ScrollAreaProps extends ComponentProps<typeof ScrollPrimitive.Root> {
    /** Ref to the scrolling viewport element (for scroll position / virtualisation). */
    viewportRef?: Ref<HTMLDivElement>;
    viewportClassName?: string;
    orientation?: 'vertical' | 'horizontal' | 'both';
}

/** Overlay scrollbars that match the theme. The viewport is keyboard-scrollable. */
export function ScrollArea({ className, viewportClassName, viewportRef, orientation = 'vertical', children, ...rest }: ScrollAreaProps) {
    return (
        <ScrollPrimitive.Root type="hover" scrollHideDelay={400} className={cn('relative overflow-hidden', className)} {...rest}>
            <ScrollPrimitive.Viewport ref={viewportRef} className={cn('size-full rounded-[inherit] [&>div]:!block', viewportClassName)}>
                {children}
            </ScrollPrimitive.Viewport>
            {orientation !== 'horizontal' ? <Bar orientation="vertical" /> : null}
            {orientation !== 'vertical' ? <Bar orientation="horizontal" /> : null}
            <ScrollPrimitive.Corner />
        </ScrollPrimitive.Root>
    );
}

function Bar({ orientation }: { orientation: 'vertical' | 'horizontal' }) {
    return (
        <ScrollPrimitive.Scrollbar
            orientation={orientation}
            className={cn(
                'flex touch-none p-0.5 transition-colors select-none',
                orientation === 'vertical' ? 'h-full w-2.5' : 'h-2.5 flex-col',
            )}
        >
            <ScrollPrimitive.Thumb className="relative flex-1 rounded-full bg-fg/20 hover:bg-fg/35" />
        </ScrollPrimitive.Scrollbar>
    );
}
