/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/ui/Dialog.test.tsx
*
* Tests that toasts stay usable over a modal dialog: pressing one never closes the dialog, and the
* toast live regions are not hidden from screen readers while it is open.
*
*/
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@/test/render';
import { Dialog } from './Dialog';
import { Toaster, toast } from './Toast';

afterEach(() => {
    act(() => toast.dismiss('x'));
    cleanup();
});

const tick = () => act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
// Radix notes a press outside on pointerdown and acts on it at the click; jsdom has no PointerEvent, a MouseEvent of that type does.
const fire = (target: EventTarget, type: string) => act(async () => void target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 })));
const press = async (target: Element) => {
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) await fire(target, type);
};

async function open(dismissible = true) {
    const onOpenChange = vi.fn();
    render(
        <>
            <Dialog open onOpenChange={onOpenChange} dismissible={dismissible} title="Unsaved edits">
                <input aria-label="field" />
            </Dialog>
            <Toaster />
        </>,
    );
    act(() => void toast.info('Saved somewhere else', { id: 'x', duration: 0, action: { label: 'Undo', onClick: () => undefined } }));
    // The outside-press listener is attached a tick after the dialog mounts.
    await tick();
    return onOpenChange;
}

describe('Dialog under a toast', () => {
    it('stays open when a toast is pressed, and still closes on a press elsewhere outside', async () => {
        const onOpenChange = await open();
        const card = document.querySelector('[data-toast]');
        if (!card) throw new Error('no toast');
        await press(card);
        // The press put the toast away, as anywhere else; the dialog under it stays.
        expect(document.querySelector('[data-toast]')).toBeNull();
        expect(onOpenChange).not.toHaveBeenCalled();

        await press(document.body);
        expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('stays open when the click has already removed the toast by the time Radix decides', async () => {
        // In the app React applies the click (the toast goes away) before the event reaches Radix's
        // listener on the document, so the pressed card is no longer in the page.
        const onOpenChange = await open();
        const card = document.querySelector('[data-toast]');
        if (!card) throw new Error('no toast');
        await fire(card, 'pointerdown');
        act(() => toast.dismiss('x'));
        expect(card.isConnected).toBe(false);
        await fire(document, 'click');
        expect(onOpenChange).not.toHaveBeenCalled();
    });

    it('keeps the toast regions readable while the rest of the page is hidden', async () => {
        await open(false);
        const regions = [...document.querySelectorAll('[aria-live]')];
        expect(regions.map((r) => r.getAttribute('aria-live')).sort()).toEqual(['assertive', 'polite']);
        for (const region of regions) expect(region.closest('[aria-hidden="true"], [inert]')).toBeNull();
        // The card under the modal still takes the pointer (the page behind does not).
        expect(document.querySelector('[data-toast]')?.classList.contains('pointer-events-auto')).toBe(true);
    });
});
