/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/lib/useInView.ts
* 
* Provides a ref callback hook that runs a callback when an element nears the scroll root.
* 
*/
import { useCallback } from 'react';

export interface InViewOptions {
    /** Observe only while true (e.g. while there is more to load). */
    enabled: boolean;
    /** The scrolling element (null: the viewport). Read when the element is attached. */
    root?: () => Element | null;
    /** How far ahead of the visible area counts as "in view". */
    rootMargin?: string;
}

/**
 * A ref callback for a sentinel element: `onEnter` runs whenever it comes within `rootMargin` of
 * the scroll root. A new `onEnter` (or options) re-attaches the observer, so a sentinel that is
 * still in view after a page was added reports again (IntersectionObserver only reports changes).
 */
export function useInView(onEnter: () => void, { enabled, root, rootMargin = '0px' }: InViewOptions): (node: HTMLElement | null) => void | (() => void) {
    return useCallback(
        (node: HTMLElement | null) => {
            if (!node || !enabled || typeof IntersectionObserver === 'undefined') return;
            const observer = new IntersectionObserver(
                (entries) => {
                    if (entries.some((e) => e.isIntersecting)) onEnter();
                },
                { root: root?.() ?? null, rootMargin },
            );
            observer.observe(node);
            return () => observer.disconnect();
        },
        [onEnter, enabled, root, rootMargin],
    );
}
