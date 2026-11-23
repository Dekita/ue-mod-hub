import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Renders long lists in pages: returns how many items to render and a ref for a sentinel element
 * placed after them. When the sentinel scrolls near the viewport the limit grows by `step`.
 * Changing `resetKey` (e.g. a new search) starts again from the first page.
 */
export function useProgressive(total: number, step: number, resetKey: unknown): { limit: number; sentinelRef: (node: HTMLElement | null) => void } {
    const [state, setState] = useState({ key: resetKey, limit: step });
    // Reset during render when the key changes (no effect round-trip, no flash of the old length).
    let limit = state.limit;
    if (state.key !== resetKey) {
        limit = step;
        setState({ key: resetKey, limit: step });
    }
    const observer = useRef<IntersectionObserver | null>(null);

    // Re-created whenever the limit grows, so a sentinel that is still in view after a page was
    // added is observed again (IntersectionObserver only reports changes).
    const sentinelRef = useCallback(
        (node: HTMLElement | null) => {
            observer.current?.disconnect();
            observer.current = null;
            if (!node || total <= limit || typeof IntersectionObserver === 'undefined') return;
            observer.current = new IntersectionObserver(
                (entries) => {
                    if (entries.some((e) => e.isIntersecting)) setState((s) => ({ ...s, limit: s.limit + step }));
                },
                { root: document.getElementById('main-scroll'), rootMargin: '800px 0px' },
            );
            observer.current.observe(node);
        },
        [total, limit, step],
    );

    useEffect(() => () => observer.current?.disconnect(), []);

    return { limit: Math.min(limit, total), sentinelRef };
}
