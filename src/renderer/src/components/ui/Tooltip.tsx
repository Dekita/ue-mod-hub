/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/ui/Tooltip.tsx
*
* The app's tooltip provider and the themed tooltip card built on Radix. Tooltips say what a
* control does beyond its label (where it leads, what happens next, why it matters), never just
* repeat the label. Icon-only controls show their name as the bold title.
*
*/
import { Tooltip as TooltipPrimitive } from 'radix-ui';
import type { ReactElement, ReactNode } from 'react';
import { cn } from '@/lib/cn';

/** Mount once near the root. */
export function TooltipProvider({ children }: { children: ReactNode }) {
    return (
        <TooltipPrimitive.Provider delayDuration={350} skipDelayDuration={250}>
            {children}
        </TooltipPrimitive.Provider>
    );
}

export type TooltipSide = 'top' | 'right' | 'bottom' | 'left';

export interface TooltipProps {
    /** The hint text. */
    content: ReactNode;
    /** Optional bold first line, e.g. an icon button's name. */
    title?: ReactNode;
    /** A single focusable element. */
    children: ReactElement;
    side?: TooltipSide;
    align?: 'start' | 'center' | 'end';
    /**
     * Never opens, without changing the tree: the child stays the same element when this flips
     * (leaving `content` empty instead renders the child alone, which mounts it anew).
     */
    disabled?: boolean;
    className?: string;
}

const isEmpty = (value: ReactNode): boolean => value === null || value === undefined || value === false || value === '';

/** A small card beside the control: an optional bold title, then the hint. */
export function Tooltip({ content, title, children, side = 'top', align = 'center', disabled, className }: TooltipProps) {
    if (isEmpty(content) && isEmpty(title)) return children;
    return (
        <TooltipPrimitive.Root open={disabled ? false : undefined}>
            <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
            <TooltipPrimitive.Portal>
                <TooltipPrimitive.Content
                    side={side}
                    align={align}
                    sideOffset={8}
                    collisionPadding={10}
                    className={cn(
                        'z-[70] max-w-[300px] animate-fade-in rounded-lg border-[length:var(--bw)] border-edge bg-card px-3 py-2 text-left text-sm leading-snug font-normal text-text shadow-popover select-none',
                        className,
                    )}
                >
                    {!isEmpty(title) ? <p className="font-bold text-heading">{title}</p> : null}
                    {!isEmpty(content) ? <p className={cn(!isEmpty(title) && 'mt-0.5 text-muted')}>{content}</p> : null}
                    <TooltipPrimitive.Arrow width={14} height={7} className="fill-[var(--c-edge)]" />
                </TooltipPrimitive.Content>
            </TooltipPrimitive.Portal>
        </TooltipPrimitive.Root>
    );
}
