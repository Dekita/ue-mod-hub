import { Tooltip as TooltipPrimitive } from 'radix-ui';
import type { ReactElement, ReactNode } from 'react';
import { cn } from '@/lib/cn';

/** Mount once near the root. */
export function TooltipProvider({ children }: { children: ReactNode }) {
    return (
        <TooltipPrimitive.Provider delayDuration={350} skipDelayDuration={200}>
            {children}
        </TooltipPrimitive.Provider>
    );
}

export interface TooltipProps {
    content: ReactNode;
    /** A single focusable element. */
    children: ReactElement;
    side?: 'top' | 'right' | 'bottom' | 'left';
    align?: 'start' | 'center' | 'end';
    /** Disable without changing the tree. */
    disabled?: boolean;
    className?: string;
}

export function Tooltip({ content, children, side = 'top', align = 'center', disabled, className }: TooltipProps) {
    if (disabled || content === null || content === undefined || content === '') return children;
    return (
        <TooltipPrimitive.Root>
            <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
            <TooltipPrimitive.Portal>
                <TooltipPrimitive.Content
                    side={side}
                    align={align}
                    sideOffset={6}
                    collisionPadding={8}
                    className={cn(
                        'z-[70] max-w-xs animate-fade-in rounded-md bg-surface-3 px-2 py-1 text-xs text-fg shadow-popover',
                        className,
                    )}
                >
                    {content}
                </TooltipPrimitive.Content>
            </TooltipPrimitive.Portal>
        </TooltipPrimitive.Root>
    );
}
