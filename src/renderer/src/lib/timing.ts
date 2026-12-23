/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/lib/timing.ts
* 
* Provides timing hooks and helpers such as debounced values and running code after paint.
* 
*/
import { useEffect, useState } from 'react';

/** `value`, once it has stopped changing for `ms`. */
export function useDebounced<T>(value: T, ms: number): T {
    const [debounced, setDebounced] = useState(value);
    useEffect(() => {
        const timer = window.setTimeout(() => setDebounced(value), ms);
        return () => window.clearTimeout(timer);
    }, [value, ms]);
    return debounced;
}

/** Runs `fn` after the browser has painted (e.g. persisting a change that is already visible). */
export function afterPaint(fn: () => void): void {
    requestAnimationFrame(() => setTimeout(fn, 0));
}
