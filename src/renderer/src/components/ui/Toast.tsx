/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/ui/Toast.tsx
* 
* Toast notifications driven by a small store, with tones and auto-dismiss timing.
* 
*/
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { create } from 'zustand';
import { cn } from '@/lib/cn';
import { useI18n } from '@/i18n';
import { CrossIcon } from './Icons';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export interface ToastOptions {
    description?: ReactNode;
    /** ms; 0 keeps it until dismissed. Defaults: 4s, errors 8s. */
    duration?: number;
    action?: { label: string; onClick: () => void };
    /** Replaces an existing toast with the same id instead of stacking. */
    id?: string;
}

interface ToastItem extends ToastOptions {
    id: string;
    tone: ToastTone;
    title: ReactNode;
    /** Changes on every push, so a toast replaced by id restarts its countdown. */
    seq: number;
}

const MAX_VISIBLE = 4;
const useToastStore = create<{ items: ToastItem[] }>(() => ({ items: [] }));
let counter = 0;

/** A toast that waits for the user (`duration: 0`) or reports a failure: not one to lose to a newer "done". */
const mustStay = (item: ToastItem): boolean => item.duration === 0 || item.tone === 'error';

/**
 * At most MAX_VISIBLE, in the order they came. Over that the oldest toast that goes away by itself
 * makes room first, so a burst of "done" messages does not push out one with a button to press or
 * an error; only when every toast is one of those does the oldest go.
 */
function trim(items: ToastItem[]): ToastItem[] {
    let kept = items;
    while (kept.length > MAX_VISIBLE) {
        const passing = kept.findIndex((item) => !mustStay(item));
        const drop = passing === -1 ? 0 : passing;
        kept = kept.filter((_, i) => i !== drop);
    }
    return kept;
}

function push(tone: ToastTone, title: ReactNode, options: ToastOptions = {}): string {
    const id = options.id ?? `t${++counter}`;
    useToastStore.setState((s) => {
        const rest = s.items.filter((item) => item.id !== id);
        return { items: trim([...rest, { ...options, id, tone, title, seq: ++counter }]) };
    });
    return id;
}

/**
 * Imperative toasts, usable anywhere (also outside React):
 *   toast.success(t('…'));  toast.error(errorMessage(e), { description });
 */
export const toast = {
    info: (title: ReactNode, options?: ToastOptions) => push('info', title, options),
    success: (title: ReactNode, options?: ToastOptions) => push('success', title, options),
    warning: (title: ReactNode, options?: ToastOptions) => push('warning', title, options),
    error: (title: ReactNode, options?: ToastOptions) => push('error', title, options),
    dismiss: (id: string) => useToastStore.setState((s) => ({ items: s.items.filter((item) => item.id !== id) })),
};

const TONE = {
    info: 'border-l-info-ink',
    success: 'border-l-success-ink',
    warning: 'border-l-warning-ink',
    error: 'border-l-danger-ink',
} as const;

/** The last pointer press that landed in the toast stack. */
let toastPress: Event | null = null;

/**
 * For a dialog's `onPointerDownOutside` / `onInteractOutside`: toasts render outside every dialog,
 * so pressing one would count as a press outside and close the dialog under it (dropping its unsaved
 * edits, or the download link of the nxm prompt). A press or focus that lands in the toast stack
 * leaves the dialog open.
 * The press is recognised by the event itself as well as by where it landed: Radix decides at the
 * click, and by then the click has put the toast away, so its card is no longer in the page.
 */
export function keepOpenForToasts(event: Event): void {
    const original = (event as CustomEvent<{ originalEvent?: Event } | null>).detail?.originalEvent;
    const inStack = event.target instanceof Element && event.target.closest('[data-toast-region]') !== null;
    if (inStack || (original !== undefined && original === toastPress)) event.preventDefault();
}

/** True while any modal dialog (Radix sets role="dialog" + data-state="open") is on screen. */
function useDialogOpen(): boolean {
    const [open, setOpen] = useState(false);
    useEffect(() => {
        const check = () => setOpen(!!document.querySelector('[role="dialog"][data-state="open"]'));
        check();
        const observer = new MutationObserver(check);
        observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-state'] });
        return () => observer.disconnect();
    }, []);
    return open;
}

/**
 * Mount once. Renders the toast stack bottom-right, above the footer; while a dialog is open it
 * moves to the top-right corner, so it never covers the dialog's footer buttons.
 * The two containers are the live regions (errors assertive, the rest polite); the cards inside
 * carry no role of their own, so each toast is announced once. (Radix leaves `aria-live`
 * elements readable while a dialog hides the rest of the page.)
 */
export function Toaster() {
    const items = useToastStore((s) => s.items);
    const dialogOpen = useDialogOpen();
    return (
        <div
            data-toast-region=""
            onPointerDownCapture={(event) => {
                toastPress = event.nativeEvent;
            }}
            data-placement={dialogOpen ? 'top' : 'bottom'}
            className={cn(
                'pointer-events-none fixed right-5 z-[80] flex w-[380px] max-w-[calc(100vw-40px)] flex-col gap-3',
                dialogOpen ? 'top-[calc(var(--titlebar-h)+12px)]' : 'bottom-[calc(var(--footer-h)+16px)]',
            )}
        >
            <div aria-live="polite" className="contents">
                {items
                    .filter((i) => i.tone !== 'error')
                    .map((item) => (
                        <ToastCard key={item.id} item={item} />
                    ))}
            </div>
            <div aria-live="assertive" className="contents">
                {items
                    .filter((i) => i.tone === 'error')
                    .map((item) => (
                        <ToastCard key={item.id} item={item} />
                    ))}
            </div>
        </div>
    );
}

function ToastCard({ item }: { item: ToastItem }) {
    const { t } = useI18n();
    const [paused, setPaused] = useState(false);
    const duration = item.duration ?? (item.tone === 'error' ? 8000 : 4000);
    const remaining = useRef(duration);
    const seq = useRef(item.seq);

    useEffect(() => {
        // Replaced by id: the new content gets its full time.
        if (seq.current !== item.seq) {
            seq.current = item.seq;
            remaining.current = duration;
        }
        if (paused || remaining.current <= 0) return;
        const started = Date.now();
        const timer = window.setTimeout(() => toast.dismiss(item.id), remaining.current);
        return () => {
            window.clearTimeout(timer);
            remaining.current -= Date.now() - started;
        };
    }, [paused, item.id, item.seq, duration]);

    return (
        // Only the card takes the pointer (the stack around it lets clicks through), and a click
        // anywhere on it puts it away, so a toast that lands on a button never keeps it covered:
        // resting the pointer on a toast pauses its countdown. The ✕ is the keyboard's way.
        // Atomic: a toast replaced by id (same card, new words) is read out whole, not just the words that changed.
        <div
            data-toast={item.tone}
            aria-atomic="true"
            onClick={() => toast.dismiss(item.id)}
            onMouseEnter={() => setPaused(true)}
            onMouseLeave={() => setPaused(false)}
            onFocus={() => setPaused(true)}
            onBlur={() => setPaused(false)}
            className={cn('umh-panel pointer-events-auto flex animate-rise-in items-start gap-3 border-l-[8px] py-3 pr-3 pl-4', TONE[item.tone])}
        >
            <div className="min-w-0 flex-1">
                <div className="text-base leading-snug font-bold break-words text-heading">{item.title}</div>
                {item.description ? <div className="mt-0.5 text-sm break-words whitespace-pre-line text-muted">{item.description}</div> : null}
                {item.action ? (
                    <button
                        type="button"
                        onClick={(event) => {
                            event.stopPropagation();
                            item.action?.onClick();
                            toast.dismiss(item.id);
                        }}
                        className="umh-blk umh-blk-xs umh-blk-primary mt-2.5"
                    >
                        <span className="umh-blk-title">{item.action.label}</span>
                    </button>
                ) : null}
            </div>
            <button
                type="button"
                onClick={() => toast.dismiss(item.id)}
                aria-label={t('common.dismiss')}
                className="-mt-0.5 grid size-7 shrink-0 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-edge hover:text-heading"
            >
                <CrossIcon className="size-3" />
            </button>
        </div>
    );
}
