/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/ui/useRadioGroup.ts
*
* Keyboard behaviour for a hand-built radio group (picture cards): one tab stop, arrow keys move
* and select, Home and End jump to the ends.
*
*/
import { useLayoutEffect, useRef } from 'react';
import type { KeyboardEvent, RefObject } from 'react';

const radiosIn = (group: HTMLElement): HTMLElement[] => [...group.querySelectorAll<HTMLElement>('[role="radio"]:not(:disabled)')];

/** Index to move to for a key, or null when the key is not one the group handles. */
export function radioKeyTarget(key: string, current: number, count: number): number | null {
    if (count === 0) return null;
    if (key === 'ArrowRight' || key === 'ArrowDown') return (current + 1) % count;
    if (key === 'ArrowLeft' || key === 'ArrowUp') return (current - 1 + count) % count;
    if (key === 'Home') return 0;
    if (key === 'End') return count - 1;
    return null;
}

/**
 * Spread the result on the `role="radiogroup"` element; its radios are plain
 * `<button role="radio" aria-checked>` elements that select on click.
 *
 *   const group = useRadioGroup<HTMLDivElement>();
 *   <div role="radiogroup" aria-labelledby={id} {...group}>…</div>
 *
 * Only the checked radio (the first one when none is) takes Tab; the arrow keys focus the next
 * radio and click it, as native radio buttons do.
 */
export function useRadioGroup<T extends HTMLElement>(): { ref: RefObject<T | null>; onKeyDown: (event: KeyboardEvent<T>) => void } {
    const ref = useRef<T | null>(null);

    // After every render: radios come and go (other games' art), and the checked one changes.
    useLayoutEffect(() => {
        if (!ref.current) return;
        const radios = radiosIn(ref.current);
        const stop = radios.find((radio) => radio.getAttribute('aria-checked') === 'true') ?? radios[0];
        for (const radio of ref.current.querySelectorAll<HTMLElement>('[role="radio"]')) radio.tabIndex = radio === stop ? 0 : -1;
    });

    const onKeyDown = (event: KeyboardEvent<T>) => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const from = (event.target as HTMLElement).closest<HTMLElement>('[role="radio"]');
        if (!from || !ref.current?.contains(from)) return;
        const radios = radiosIn(ref.current);
        const next = radioKeyTarget(event.key, radios.indexOf(from), radios.length);
        if (next === null) return;
        event.preventDefault();
        const target = radios[next];
        if (!target || target === from) return;
        target.focus();
        target.click();
    };

    return { ref, onKeyDown };
}
