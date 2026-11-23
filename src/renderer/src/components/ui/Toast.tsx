import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { create } from 'zustand';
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
    info: 'border-l-info-ink',
    success: 'border-l-success-ink',
    warning: 'border-l-warning-ink',
    error: 'border-l-danger-ink',
} as const;

/** Mount once. Renders the toast stack bottom-right, above the footer. */
export function Toaster() {
    const items = useToastStore((s) => s.items);
    return (
        <div className="pointer-events-none fixed right-5 bottom-[calc(var(--footer-h)+16px)] z-[80] flex w-[380px] max-w-[calc(100vw-40px)] flex-col gap-3">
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
            className={cn('umh-panel pointer-events-auto flex animate-rise-in items-start gap-3 border-l-[8px] py-3 pr-3 pl-4', TONE[item.tone])}
        >
            <div className="min-w-0 flex-1">
                <div className="text-base leading-snug font-bold break-words text-heading">{item.title}</div>
                {item.description ? <div className="mt-0.5 text-sm break-words text-muted">{item.description}</div> : null}
                {item.action ? (
                    <button
                        type="button"
                        onClick={() => {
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
                <svg viewBox="0 0 14 14" className="size-3" fill="none" stroke="currentColor" strokeWidth={3} aria-hidden>
                    <path d="M2.5 2.5l9 9M11.5 2.5l-9 9" />
                </svg>
            </button>
        </div>
    );
}
