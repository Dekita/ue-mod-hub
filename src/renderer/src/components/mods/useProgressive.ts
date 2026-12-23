/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/useProgressive.ts
* 
* Hook that renders long lists in pages, growing the limit as a sentinel scrolls into view.
* 
*/
import { useCallback, useState } from 'react';
import { useInView } from '@/lib/useInView';
import { mainScrollRoot } from '@/components/shell/main-scroll';

/**
 * Renders long lists in pages: returns how many items to render and a ref for a sentinel element
 * placed after them. When the sentinel scrolls near the viewport the limit grows by `step`.
 * Changing `resetKey` (e.g. a new search) starts again from the first page.
 */
export function useProgressive(
    total: number,
    step: number,
    resetKey: unknown,
    root: () => Element | null = mainScrollRoot,
): { limit: number; sentinelRef: (node: HTMLElement | null) => void } {
    const [state, setState] = useState({ key: resetKey, limit: step });
    // Reset during render when the key changes (no effect round-trip, no flash of the old length).
    let limit = state.limit;
    if (state.key !== resetKey) {
        limit = step;
        setState({ key: resetKey, limit: step });
    }
    // A new callback per limit, so the sentinel is observed again after each page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const grow = useCallback(() => setState((s) => ({ ...s, limit: s.limit + step })), [step, limit]);
    const sentinelRef = useInView(grow, { enabled: total > limit, root, rootMargin: '800px 0px' });
    return { limit: Math.min(limit, total), sentinelRef };
}
