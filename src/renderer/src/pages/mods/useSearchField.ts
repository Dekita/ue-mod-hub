/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/mods/useSearchField.ts
* 
* Mirrors a text field into a URL query parameter with debounced writes and follows URL changes.
* 
*/
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useDebounced } from '@/lib/timing';

/**
 * A text field mirrored into the URL query parameter `name`: typing writes it (debounced,
 * replacing the history entry), and the field follows the URL when it changes under it (Back,
 * Forward, a link). Returns the field text, its setter and the URL value (what to search for).
 *
 * The URL is written only when the typed text changes and differs from it: setSearchParams always
 * navigates (relative to the location it was created for), so writing on every location change
 * used to undo redirects.
 */
export function useSearchField(name: string, delayMs: number): [input: string, setInput: (value: string) => void, urlValue: string] {
    const [params, setParams] = useSearchParams();
    const urlValue = params.get(name) ?? '';
    const [input, setInput] = useState(urlValue);
    const debounced = useDebounced(input.trim(), delayMs);

    // A URL change that is our own write (it now equals the debounced text) leaves what the user
    // is still typing alone; any other one replaces the field.
    const [seen, setSeen] = useState(urlValue);
    if (urlValue !== seen) {
        setSeen(urlValue);
        if (urlValue !== debounced) setInput(urlValue);
    }

    const latest = useRef({ params, setParams });
    useEffect(() => {
        latest.current = { params, setParams };
    });
    useEffect(() => {
        const { params: current, setParams: write } = latest.current;
        if ((current.get(name) ?? '') === debounced) return;
        write(
            (prev) => {
                const next = new URLSearchParams(prev);
                if (debounced) next.set(name, debounced);
                else next.delete(name);
                return next;
            },
            { replace: true },
        );
    }, [debounced, name]);

    return [input, setInput, urlValue];
}
