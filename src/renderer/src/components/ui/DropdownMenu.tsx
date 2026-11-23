import { DropdownMenu as Menu } from 'radix-ui';
import { Check } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/cn';
import type { IconComponent } from './Button';

export const DropdownMenu = Menu.Root;
export const DropdownMenuTrigger = Menu.Trigger;
export const DropdownMenuGroup = Menu.Group;

/** Shared by Select and the game select bar. */
export const menuContentClasses = 'z-[60] min-w-[220px] animate-fade-in rounded-[10px] border-3 border-edge bg-panel p-1 shadow-popover';
export const menuItemClasses =
    'relative flex cursor-pointer select-none items-center gap-3 rounded-md px-3 py-2 text-base text-text outline-none transition-colors duration-100 ' +
    'data-[highlighted]:bg-pri data-[highlighted]:text-on-pri data-[disabled]:pointer-events-none data-[disabled]:opacity-50';

export function DropdownMenuContent({ className, sideOffset = 6, align = 'start', ...rest }: ComponentProps<typeof Menu.Content>) {
    return (
        <Menu.Portal>
            <Menu.Content sideOffset={sideOffset} align={align} collisionPadding={8} className={cn(menuContentClasses, className)} {...rest} />
        </Menu.Portal>
    );
}

export interface DropdownMenuItemProps extends ComponentProps<typeof Menu.Item> {
    /** @deprecated Ignored: menu items are plain text in this design. */
    icon?: IconComponent;
    tone?: 'default' | 'danger';
    shortcut?: ReactNode;
}

export function DropdownMenuItem({ className, icon: _icon, tone = 'default', shortcut, children, ...rest }: DropdownMenuItemProps) {
    return (
        <Menu.Item
            className={cn(menuItemClasses, tone === 'danger' && 'text-danger-ink data-[highlighted]:bg-danger data-[highlighted]:text-on-danger', className)}
            {...rest}
        >
            <span className="min-w-0 flex-1 truncate">{children}</span>
            {shortcut ? <span className="ml-4 text-sm text-muted">{shortcut}</span> : null}
        </Menu.Item>
    );
}

export function DropdownMenuCheckboxItem({ className, children, ...rest }: ComponentProps<typeof Menu.CheckboxItem>) {
    return (
        <Menu.CheckboxItem className={cn(menuItemClasses, 'pl-9', className)} {...rest}>
            <Menu.ItemIndicator className="absolute left-3 inline-flex">
                <Check className="size-4" strokeWidth={3} aria-hidden />
            </Menu.ItemIndicator>
            {children}
        </Menu.CheckboxItem>
    );
}

export function DropdownMenuLabel({ className, ...rest }: ComponentProps<typeof Menu.Label>) {
    return <Menu.Label className={cn('px-3 pt-2 pb-1 text-sm font-bold text-muted', className)} {...rest} />;
}

export function DropdownMenuSeparator({ className, ...rest }: ComponentProps<typeof Menu.Separator>) {
    return <Menu.Separator className={cn('-mx-1 my-1 h-[3px] bg-edge', className)} {...rest} />;
}
