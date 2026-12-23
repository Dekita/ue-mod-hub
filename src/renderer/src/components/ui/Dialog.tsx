/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/ui/Dialog.tsx
* 
* Modal dialog wrapper on Radix with a title, description and close button.
* 
*/
import { Dialog as DialogPrimitive } from 'radix-ui';
import type { Key, KeyboardEvent, ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { useI18n } from '@/i18n';
import { CloseButton } from './IconButton';
import { keepOpenForToasts } from './Toast';

export interface DialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    title: ReactNode;
    /** Muted line under the title (a Facts line works well here). */
    description?: ReactNode;
    /** Body content. */
    children?: ReactNode;
    /**
     * Block buttons, right aligned above a 3px rule, each at least 150px wide. All blocks in one
     * footer share a size: `md` when any of them has a subtitle, otherwise `sm`.
     */
    footer?: ReactNode;
    /** sm 460 (confirm, short notices) · md 580 (forms, prompts) · lg 800 (lists, details). */
    size?: 'sm' | 'md' | 'lg';
    /** Prevent closing by Esc/outside click (e.g. while saving). */
    dismissible?: boolean;
    /** Hide the corner close button. */
    hideClose?: boolean;
    /** Artwork under the header (e.g. a Frame), inset 10px like the mockup. */
    media?: ReactNode;
    className?: string;
    bodyClassName?: string;
    footerClassName?: string;
    /** Controls beside the ✕ (e.g. previous / next). */
    headerActions?: ReactNode;
    onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
    /** A new key starts the body afresh (scrolled to the top) without reopening the dialog. */
    bodyKey?: Key;
    /** Where focus goes on open (the first control by default); call `preventDefault` to move it yourself. */
    onOpenAutoFocus?: (event: Event) => void;
    /** Where focus goes on close; call `preventDefault` to move it yourself. */
    onCloseAutoFocus?: (event: Event) => void;
}

const SIZES = { sm: 'max-w-[460px]', md: 'max-w-[580px]', lg: 'max-w-[800px]' } as const;

/**
 * The mockup modal: a chunky panel over a dark scrim, header with a heavy title and the square
 * white-bordered ✕, a scrolling body, and a footer of block buttons.
 * Radix: focus is trapped, Esc closes, focus returns to the trigger on close.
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
    footerClassName,
    headerActions,
    onKeyDown,
    bodyKey,
    onOpenAutoFocus,
    onCloseAutoFocus,
}: DialogProps) {
    const { t } = useI18n();
    return (
        <DialogPrimitive.Root open={open} onOpenChange={(next) => (dismissible || next ? onOpenChange(next) : undefined)}>
            <DialogPrimitive.Portal>
                <DialogPrimitive.Overlay className="fixed inset-0 z-50 animate-fade-in bg-[color-mix(in_oklab,var(--c-body)_78%,transparent)]" />
                <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center px-6 pt-[calc(var(--titlebar-h)+20px)] pb-6">
                    <DialogPrimitive.Content
                        onEscapeKeyDown={(e) => (dismissible ? undefined : e.preventDefault())}
                        onPointerDownOutside={(e) => (dismissible ? keepOpenForToasts(e) : e.preventDefault())}
                        onInteractOutside={keepOpenForToasts}
                        onOpenAutoFocus={onOpenAutoFocus}
                        onCloseAutoFocus={onCloseAutoFocus}
                        onKeyDown={onKeyDown}
                        className={cn('umh-panel bg-panel pointer-events-auto relative flex outline-none max-h-full w-full animate-rise-in flex-col overflow-hidden', SIZES[size], className)}
                    >
                        <div className="flex shrink-0 items-start gap-4 border-b-3 border-edge px-[22px] py-[18px]">
                            <div className="min-w-0 flex-1">
                                <DialogPrimitive.Title className="umh-h-dialog">{title}</DialogPrimitive.Title>
                                {description ? (
                                    <DialogPrimitive.Description asChild>
                                        <div className="umh-facts mt-1">{description}</div>
                                    </DialogPrimitive.Description>
                                ) : (
                                    <DialogPrimitive.Description asChild>
                                        <div className="sr-only">{title}</div>
                                    </DialogPrimitive.Description>
                                )}
                            </div>
                            {headerActions ? <div className="flex shrink-0 items-center gap-1.5">{headerActions}</div> : null}
                            {!hideClose && dismissible ? (
                                <DialogPrimitive.Close asChild>
                                    <CloseButton label={t('common.close')} />
                                </DialogPrimitive.Close>
                            ) : null}
                        </div>
                        {media ? <div className="shrink-0 px-2.5 pt-2.5">{media}</div> : null}
                        {children ? <div key={bodyKey} className={cn('min-h-0 flex-1 overflow-y-auto px-[22px] py-4', bodyClassName)}>{children}</div> : null}
                        {footer ? (
                            <div className={cn('flex shrink-0 flex-wrap items-center justify-end gap-3 border-t-3 border-edge px-2.5 pt-3 pb-3.5 [&_.umh-blk]:min-w-[150px]', footerClassName)}>{footer}</div>
                        ) : null}
                    </DialogPrimitive.Content>
                </div>
            </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
    );
}
