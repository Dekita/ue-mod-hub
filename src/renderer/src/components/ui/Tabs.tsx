import { Tabs as TabsPrimitive } from 'radix-ui';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/cn';
import type { IconComponent } from './Button';

export interface TabsProps extends ComponentProps<typeof TabsPrimitive.Root> {
    /** @deprecated Ignored: every tab strip is the segmented strip. */
    variant?: 'underline' | 'pills';
}

/** Radix tabs rendered as the segmented strip. Arrow keys move between cells; content is focusable. */
export function Tabs({ variant: _variant, className, ...rest }: TabsProps) {
    return <TabsPrimitive.Root className={cn('flex min-h-0 flex-col', className)} {...rest} />;
}

export interface TabsListProps extends ComponentProps<typeof TabsPrimitive.List> {
    size?: 'sm' | 'md';
}

/** One bordered strip; cells divided by 3px lines. */
export function TabsList({ className, size = 'md', ...rest }: TabsListProps) {
    return <TabsPrimitive.List className={cn('umh-seg shrink-0', size === 'sm' && 'umh-seg-sm', className)} {...rest} />;
}

export interface TabsTriggerProps extends ComponentProps<typeof TabsPrimitive.Trigger> {
    /** @deprecated Ignored: cells are text only. */
    icon?: IconComponent;
    /** Count after the label, e.g. "Installed · 17". */
    adornment?: ReactNode;
}

export function TabsTrigger({ className, icon: _icon, adornment, children, ...rest }: TabsTriggerProps) {
    return (
        <TabsPrimitive.Trigger className={cn('umh-seg-cell', className)} {...rest}>
            {children}
            {adornment !== undefined && adornment !== null && adornment !== false ? (
                <>
                    {' · '}
                    {adornment}
                </>
            ) : null}
        </TabsPrimitive.Trigger>
    );
}

export function TabsContent({ className, ...rest }: ComponentProps<typeof TabsPrimitive.Content>) {
    return <TabsPrimitive.Content className={cn('min-h-0 focus-visible:outline-none', className)} {...rest} />;
}

export interface SegTabsItem<V extends string = string> {
    value: V;
    label: ReactNode;
    disabled?: boolean;
}

export interface SegTabsProps<V extends string = string> {
    items: readonly SegTabsItem<V>[];
    value: V;
    onValueChange: (value: V) => void;
    /** Accessible name of the strip. */
    'aria-label': string;
    size?: 'sm' | 'md';
    className?: string;
}

/**
 * A standalone segmented strip (filters, feeds) when there is no TabsContent to pair with.
 *
 *   <SegTabs aria-label="Feed" value={feed} onValueChange={setFeed} items={[{ value: 'trending', label: 'Trending' }]} />
 */
export function SegTabs<V extends string = string>({ items, value, onValueChange, size, className, ...aria }: SegTabsProps<V>) {
    return (
        <TabsPrimitive.Root value={value} onValueChange={(v) => onValueChange(v as V)}>
            <TabsList aria-label={aria['aria-label']} size={size} className={className}>
                {items.map((item) => (
                    <TabsTrigger key={item.value} value={item.value} disabled={item.disabled}>
                        {item.label}
                    </TabsTrigger>
                ))}
            </TabsList>
        </TabsPrimitive.Root>
    );
}
