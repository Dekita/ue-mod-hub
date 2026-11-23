import { Tabs as TabsPrimitive } from 'radix-ui';
import { createContext, useContext } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/cn';
import type { IconComponent } from './Button';

type TabsVariant = 'underline' | 'pills';
const VariantContext = createContext<TabsVariant>('underline');

export interface TabsProps extends ComponentProps<typeof TabsPrimitive.Root> {
    variant?: TabsVariant;
}

/** Radix tabs. Arrow keys move between triggers; content is focusable. */
export function Tabs({ variant = 'underline', className, ...rest }: TabsProps) {
    return (
        <VariantContext.Provider value={variant}>
            <TabsPrimitive.Root className={cn('flex min-h-0 flex-col', className)} {...rest} />
        </VariantContext.Provider>
    );
}

export function TabsList({ className, ...rest }: ComponentProps<typeof TabsPrimitive.List>) {
    const variant = useContext(VariantContext);
    return (
        <TabsPrimitive.List
            className={cn(
                'flex shrink-0 items-center overflow-x-auto [scrollbar-width:none]',
                variant === 'underline' ? 'gap-1 border-b border-line' : 'gap-1 rounded-lg bg-surface-0/50 p-1',
                className,
            )}
            {...rest}
        />
    );
}

export interface TabsTriggerProps extends ComponentProps<typeof TabsPrimitive.Trigger> {
    icon?: IconComponent;
    /** Small count or badge after the label. */
    adornment?: ReactNode;
}

export function TabsTrigger({ className, icon: Icon, adornment, children, ...rest }: TabsTriggerProps) {
    const variant = useContext(VariantContext);
    return (
        <TabsPrimitive.Trigger
            className={cn(
                'inline-flex shrink-0 items-center gap-2 whitespace-nowrap text-sm font-medium text-fg-muted transition-colors',
                'hover:text-fg focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus disabled:opacity-50',
                variant === 'underline'
                    ? '-mb-px h-9 border-b-2 border-transparent px-3 data-[state=active]:border-primary-ink data-[state=active]:text-fg'
                    : 'h-7 rounded-md px-3 data-[state=active]:bg-surface-3 data-[state=active]:text-fg data-[state=active]:shadow-sm',
                className,
            )}
            {...rest}
        >
            {Icon ? <Icon className="size-4 max-[1180px]:hidden" aria-hidden /> : null}
            {children}
            {adornment}
        </TabsPrimitive.Trigger>
    );
}

export function TabsContent({ className, ...rest }: ComponentProps<typeof TabsPrimitive.Content>) {
    return <TabsPrimitive.Content className={cn('min-h-0 focus-visible:outline-none', className)} {...rest} />;
}
