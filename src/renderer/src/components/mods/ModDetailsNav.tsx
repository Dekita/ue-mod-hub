/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/ModDetailsNav.tsx
*
* Stepping through the list the details dialog was opened from: the ‹ › buttons in its header, ← / →,
* and where focus goes when it opens and closes.
*
*/
import type { KeyboardEvent } from 'react';
import { ChevronLeftIcon, ChevronRightIcon, IconButton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { useI18n } from '@/i18n';

export interface ModDetailsNav {
    /** 0-based place of this mod in the list. */
    index: number;
    count: number;
    onPrevious: (() => void) | null;
    onNext: (() => void) | null;
}

/** Keys that stay with the control they are pressed in (tabs, the picture strip, sliders, fields, menus). */
function ownsArrowKeys(target: EventTarget): boolean {
    return (
        target instanceof Element &&
        Boolean(target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="tablist"], [role="toolbar"], [role="slider"], [role="menu"], [role="listbox"], [role="radiogroup"]'))
    );
}

/**
 * The key was pressed in something open on top of the details (a nested dialog, a menu, the
 * lightbox): those render outside the dialog's element, and their events reach its handler only
 * because React passes them up to the component that opened them.
 */
function pressedOnTop(event: KeyboardEvent<HTMLDivElement>): boolean {
    return !(event.target instanceof Node && event.currentTarget.contains(event.target));
}

export function useDetailsStepping(nav: ModDetailsNav | null | undefined, modId: number) {
    const { t } = useI18n();
    const step = (go: (() => void) | null | undefined) => (go ? go() : undefined);
    const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        // With a modifier the arrows mean something else (Shift selects text, Alt goes back in history).
        if (!nav || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || pressedOnTop(event) || ownsArrowKeys(event.target)) return;
        const go = { ArrowLeft: nav.onPrevious, ArrowRight: nav.onNext }[event.key];
        if (go === undefined) return;
        event.preventDefault();
        step(go);
    };
    // Ends of the list: the buttons stay focusable (a disabled button would drop focus out of the dialog).
    const navButtons = nav ? (
        <>
            <span className="mr-1 text-sm text-muted tabular">{t('mods.details.position', { index: nav.index + 1, count: nav.count })}</span>
            <IconButton icon={ChevronLeftIcon} label={t('mods.details.previousMod')} aria-disabled={!nav.onPrevious || undefined} className={cn(!nav.onPrevious && 'opacity-45')} onClick={() => step(nav.onPrevious)} />
            <IconButton icon={ChevronRightIcon} label={t('mods.details.nextMod')} aria-disabled={!nav.onNext || undefined} className={cn(!nav.onNext && 'opacity-45')} onClick={() => step(nav.onNext)} />
        </>
    ) : null;
    // With stepping, the dialog itself takes focus on open (so ← / → work at once, and no tooltip pops up on ‹).
    const onOpenAutoFocus = (event: Event) => {
        if (!nav || !(event.target instanceof HTMLElement)) return;
        event.preventDefault();
        event.target.focus();
    };
    // After stepping, closing goes back to the last mod shown in the list rather than the one first opened.
    const onCloseAutoFocus = (event: Event) => {
        const row = nav ? document.querySelector<HTMLElement>(`[data-mod-id="${modId}"]`) : null;
        if (!row) return;
        event.preventDefault();
        row.focus();
    };
    return { onKeyDown, navButtons, onOpenAutoFocus, onCloseAutoFocus };
}
