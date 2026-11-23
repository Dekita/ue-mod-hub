import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { create } from 'zustand';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useT } from '@/i18n';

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
}

const MAX_VISIBLE = 4;
const useToastStore = create<{ items: ToastItem[] }>(() => ({ items: [] }));
let counter = 0;

function push(tone: ToastTone, title: ReactNode, options: ToastOptions = {}): string {
    const id = options.id ?? `t${++counter}`;
    useToastStore.setState((s) => {
        const rest = s.items.filter((item) => item.id !== id);
        return { items: [...rest, { ...options, id, tone, title }].slice(-MAX_VISIBLE) };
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
    info: { icon: Info, className: 'text-info-ink' },
    success: { icon: CheckCircle2, className: 'text-success-ink' },
    warning: { icon: AlertTriangle, className: 'text-warning-ink' },
    error: { icon: XCircle, className: 'text-danger-ink' },
} as const;

/** Mount once. Renders the toast stack in the bottom-right corner. */
export function Toaster() {
    const items = useToastStore((s) => s.items);
    return (
        <div className="pointer-events-none fixed right-4 bottom-16 z-[80] flex w-[360px] max-w-[calc(100vw-32px)] flex-col gap-2">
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
    const t = useT();
    const [paused, setPaused] = useState(false);
    const remaining = useRef(item.duration ?? (item.tone === 'error' ? 8000 : 4000));
    const { icon: Icon, className } = TONE[item.tone];

    useEffect(() => {
        if (paused || remaining.current <= 0) return;
        const started = Date.now();
        const timer = window.setTimeout(() => toast.dismiss(item.id), remaining.current);
        return () => {
            window.clearTimeout(timer);
            remaining.current -= Date.now() - started;
        };
    }, [paused, item.id]);

    return (
        <div
            role={item.tone === 'error' ? 'alert' : 'status'}
            onMouseEnter={() => setPaused(true)}
            onMouseLeave={() => setPaused(false)}
            onFocus={() => setPaused(true)}
            onBlur={() => setPaused(false)}
            className="pointer-events-auto flex animate-slide-up items-start gap-3 rounded-lg border border-line bg-surface-2 p-3 shadow-lg"
        >
            <Icon className={cn('mt-0.5 size-4 shrink-0', className)} aria-hidden />
            <div className="min-w-0 flex-1">
                <div className="text-sm font-medium break-words text-fg">{item.title}</div>
                {item.description ? <div className="mt-0.5 text-xs break-words text-fg-muted">{item.description}</div> : null}
                {item.action ? (
                    <button
                        type="button"
                        onClick={() => {
                            item.action?.onClick();
                            toast.dismiss(item.id);
                        }}
                        className="mt-2 text-xs font-semibold text-primary-ink hover:underline focus-visible:outline-2 focus-visible:outline-focus"
                    >
                        {item.action.label}
                    </button>
                ) : null}
            </div>
            <button
                type="button"
                onClick={() => toast.dismiss(item.id)}
                aria-label={t('common.dismiss')}
                className="-mt-0.5 -mr-1 rounded p-0.5 text-fg-subtle hover:bg-surface-3 hover:text-fg focus-visible:outline-2 focus-visible:outline-focus"
            >
                <X className="size-4" aria-hidden />
            </button>
        </div>
    );
}
