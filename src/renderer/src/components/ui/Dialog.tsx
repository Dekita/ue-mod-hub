import { Dialog as DialogPrimitive } from 'radix-ui';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { useT } from '@/i18n';
import { IconButton } from './IconButton';

export interface DialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    title: ReactNode;
    description?: ReactNode;
    /** Body content. */
    children?: ReactNode;
    /** Buttons row, right aligned. */
    footer?: ReactNode;
    size?: 'sm' | 'md' | 'lg' | 'xl';
    /** Prevent closing by Esc/outside click (e.g. while saving). */
    dismissible?: boolean;
    /** Hide the corner close button. */
    hideClose?: boolean;
    /** Optional artwork/header element above the title. */
    media?: ReactNode;
    className?: string;
    bodyClassName?: string;
}

const SIZES = { sm: 'max-w-[400px]', md: 'max-w-[520px]', lg: 'max-w-[720px]', xl: 'max-w-[920px]' } as const;

/**
 * Modal dialog (radix): focus is trapped, Esc closes, focus returns to the trigger on close.
 * Scrolls its body when content is taller than the window.
 */
export function Dialog({
    open,
    onOpenChange,
    title,
    description,
    children,
    footer,
    size = 'md',
    dismissible = true,
    hideClose = false,
    media,
    className,
    bodyClassName,
}: DialogProps) {
    const t = useT();
    return (
        <DialogPrimitive.Root open={open} onOpenChange={(next) => (dismissible || next ? onOpenChange(next) : undefined)}>
            <DialogPrimitive.Portal>
                <DialogPrimitive.Overlay className="fixed inset-0 z-50 animate-fade-in bg-black/60 backdrop-blur-[2px]" />
                <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-6 pt-[calc(var(--titlebar-h)+16px)]">
                    <DialogPrimitive.Content
                        onEscapeKeyDown={(e) => (dismissible ? undefined : e.preventDefault())}
                        onPointerDownOutside={(e) => (dismissible ? undefined : e.preventDefault())}
                        className={cn(
                            'pointer-events-auto relative flex max-h-full w-full animate-scale-in flex-col overflow-hidden rounded-xl border border-line bg-surface-1 shadow-lg',
                            SIZES[size],
                            className,
                        )}
                    >
                        {media}
                        <div className="flex shrink-0 items-start gap-4 px-5 pt-4 pb-3">
                            <div className="min-w-0 flex-1">
                                <DialogPrimitive.Title className="text-lg font-semibold text-fg">{title}</DialogPrimitive.Title>
                                {description ? (
                                    <DialogPrimitive.Description className="mt-1 text-sm text-fg-muted">{description}</DialogPrimitive.Description>
                                ) : (
                                    <DialogPrimitive.Description className="sr-only">{title}</DialogPrimitive.Description>
                                )}
                            </div>
                            {!hideClose && dismissible ? (
                                <DialogPrimitive.Close asChild>
                                    <IconButton icon={X} label={t('common.close')} size="sm" tooltip={false} className="-mr-1.5" />
                                </DialogPrimitive.Close>
                            ) : null}
                        </div>
                        {children ? <div className={cn('min-h-0 flex-1 overflow-y-auto px-5 pb-4', bodyClassName)}>{children}</div> : null}
                        {footer ? (
                            <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line bg-surface-0/40 px-5 py-3">{footer}</div>
                        ) : null}
                    </DialogPrimitive.Content>
                </div>
            </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
    );
}

export const DialogClose = DialogPrimitive.Close;
