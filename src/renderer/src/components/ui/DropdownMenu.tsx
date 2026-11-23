import { DropdownMenu as Menu } from 'radix-ui';
import { Check } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/cn';
import type { IconComponent } from './Button';

export const DropdownMenu = Menu.Root;
export const DropdownMenuTrigger = Menu.Trigger;
export const DropdownMenuGroup = Menu.Group;

export function DropdownMenuContent({ className, sideOffset = 6, align = 'start', ...rest }: ComponentProps<typeof Menu.Content>) {
    return (
        <Menu.Portal>
            <Menu.Content
                sideOffset={sideOffset}
                align={align}
                collisionPadding={8}
                className={cn('z-[60] min-w-[200px] animate-fade-in rounded-lg bg-surface-2 p-1 shadow-popover', className)}
                {...rest}
            />
        </Menu.Portal>
    );
}

const itemBase =
    'relative flex cursor-default select-none items-center gap-2.5 rounded-md px-2 py-1.5 text-sm text-fg outline-none ' +
    'data-[highlighted]:bg-surface-3 data-[disabled]:pointer-events-none data-[disabled]:opacity-50';

export interface DropdownMenuItemProps extends ComponentProps<typeof Menu.Item> {
    icon?: IconComponent;
    tone?: 'default' | 'danger';
    shortcut?: ReactNode;
}

export function DropdownMenuItem({ className, icon: Icon, tone = 'default', shortcut, children, ...rest }: DropdownMenuItemProps) {
    return (
        <Menu.Item className={cn(itemBase, tone === 'danger' && 'text-danger-ink data-[highlighted]:bg-danger data-[highlighted]:text-on-danger', className)} {...rest}>
            {Icon ? <Icon className="size-4 shrink-0 opacity-80" aria-hidden /> : null}
            <span className="min-w-0 flex-1 truncate">{children}</span>
            {shortcut ? <span className="ml-4 text-xs text-fg-subtle">{shortcut}</span> : null}
        </Menu.Item>
    );
}

export function DropdownMenuCheckboxItem({ className, children, ...rest }: ComponentProps<typeof Menu.CheckboxItem>) {
    return (
        <Menu.CheckboxItem className={cn(itemBase, 'pl-8', className)} {...rest}>
            <Menu.ItemIndicator className="absolute left-2 inline-flex">
                <Check className="size-4 text-primary-ink" aria-hidden />
            </Menu.ItemIndicator>
            {children}
        </Menu.CheckboxItem>
    );
}

export function DropdownMenuLabel({ className, ...rest }: ComponentProps<typeof Menu.Label>) {
    return <Menu.Label className={cn('px-2 pt-1.5 pb-1 text-2xs font-semibold tracking-wider text-fg-subtle uppercase', className)} {...rest} />;
}

export function DropdownMenuSeparator({ className, ...rest }: ComponentProps<typeof Menu.Separator>) {
    return <Menu.Separator className={cn('mx-1 my-1 h-px bg-line', className)} {...rest} />;
}
