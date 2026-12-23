/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/ui/Tabs.tsx
* 
* Radix tabs styled as a segmented strip with focusable content, and the same strip as a
* single-choice radio group and as route links.
* 
*/
import { Tabs as TabsPrimitive } from 'radix-ui';
import type { ComponentProps, MouseEvent, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { cn } from '@/lib/cn';
import { useRadioGroup } from './useRadioGroup';

export type TabsProps = ComponentProps<typeof TabsPrimitive.Root>;

/** Radix tabs rendered as the segmented strip. Arrow keys move between cells; content is focusable. */
export function Tabs({ className, ...rest }: TabsProps) {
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
    /** Count after the label, e.g. "Installed · 17". */
    adornment?: ReactNode;
}

export function TabsTrigger({ className, adornment, children, ...rest }: TabsTriggerProps) {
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
 * A standalone segmented strip that picks one value (log level, grid or list, text size). There is
 * no panel behind it, so it is a radio group and not tabs: one tab stop, arrow keys move and select.
 *
 *   <SegTabs aria-label="Feed" value={feed} onValueChange={setFeed} items={[{ value: 'trending', label: 'Trending' }]} />
 */
export function SegTabs<V extends string = string>({ items, value, onValueChange, size, className, ...aria }: SegTabsProps<V>) {
    const group = useRadioGroup<HTMLDivElement>();
    return (
        <div role="radiogroup" aria-label={aria['aria-label']} className={cn('umh-seg shrink-0', size === 'sm' && 'umh-seg-sm', className)} {...group}>
            {items.map((item) => {
                const checked = item.value === value;
                return (
                    <button
                        key={item.value}
                        type="button"
                        role="radio"
                        aria-checked={checked}
                        disabled={item.disabled}
                        className="umh-seg-cell"
                        // The strip's selected look keys on data-state, as the tab strip's does.
                        data-state={checked ? 'active' : 'inactive'}
                        onClick={checked ? undefined : () => onValueChange(item.value)}
                    >
                        {item.label}
                    </button>
                );
            })}
        </div>
    );
}

export interface SegNavItem<V extends string = string> {
    value: V;
    label: ReactNode;
    /** Route the cell links to. */
    to: string;
}

export interface SegNavProps<V extends string = string> {
    items: readonly SegNavItem<V>[];
    /** The cell for the current route; '' when none is (e.g. while searching). */
    value: V | '';
    /** Accessible name of the nav landmark. */
    'aria-label': string;
    /** Runs before navigating (e.g. to clear a search field). */
    onNavigate?: (value: V, event: MouseEvent<HTMLAnchorElement>) => void;
    size?: 'sm' | 'md';
    className?: string;
}

/**
 * The segmented strip for cells that change the route (Installed / Downloaded / Trending …). Each
 * cell is a link, the current one marked `aria-current="page"`: Tab moves between them and nothing
 * navigates until one is activated (tabs would load each view as the arrow keys pass over it).
 *
 *   <SegNav aria-label="Mods" value="installed" items={[{ value: 'installed', label: 'Installed', to: '/mods/installed' }]} />
 */
export function SegNav<V extends string = string>({ items, value, onNavigate, size, className, ...aria }: SegNavProps<V>) {
    return (
        <nav aria-label={aria['aria-label']} className={cn('umh-seg shrink-0', size === 'sm' && 'umh-seg-sm', className)}>
            {items.map((item) => {
                const current = item.value === value;
                return (
                    <Link
                        key={item.value}
                        to={item.to}
                        className="umh-seg-cell"
                        aria-current={current ? 'page' : undefined}
                        data-state={current ? 'active' : 'inactive'}
                        onClick={onNavigate ? (event) => onNavigate(item.value, event) : undefined}
                    >
                        {item.label}
                    </Link>
                );
            })}
        </nav>
    );
}
