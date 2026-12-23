/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/ui/Toast.test.tsx
* 
* Tests for toast auto-dismiss timing (including toasts replaced by id), live-region roles,
* moving the stack clear of an open dialog, and getting a toast out of the way with a click.
* 
*/
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@/test/render';
import { Toaster, toast } from './Toast';

const shown = () => [...document.querySelectorAll('[data-toast]')].map((el) => el.textContent);
const placement = () => document.querySelector('[data-placement]')?.getAttribute('data-placement');

beforeEach(() => {
    vi.useFakeTimers();
    render(<Toaster />);
});
afterEach(() => {
    act(() => toast.dismiss('x'));
    cleanup();
    vi.useRealTimers();
});

describe('Toaster', () => {
    it('dismisses a toast after its duration', () => {
        act(() => void toast.info('hello', { id: 'x', duration: 1000 }));
        expect(shown()).toEqual(['hello']);
        act(() => {
            vi.advanceTimersByTime(1000);
        });
        expect(shown()).toEqual([]);
    });

    it('restarts the countdown when a toast is replaced by id', () => {
        act(() => void toast.info('first', { id: 'x', duration: 1000 }));
        act(() => {
            vi.advanceTimersByTime(800);
        });
        act(() => void toast.info('second', { id: 'x', duration: 1000 }));
        act(() => {
            vi.advanceTimersByTime(800);
        });
        expect(shown()).toEqual(['second']);
        act(() => {
            vi.advanceTimersByTime(200);
        });
        expect(shown()).toEqual([]);
    });

    it('announces an error once: inside the assertive region, with no role of its own', () => {
        act(() => void toast.error('broke', { id: 'x', duration: 0 }));
        const card = document.querySelector('[data-toast="error"]');
        expect(card?.closest('[aria-live="assertive"]')).not.toBeNull();
        expect(document.querySelectorAll('[role="alert"], [role="status"]')).toHaveLength(0);
    });

    it('reads a toast out whole when it is replaced by id', () => {
        act(() => void toast.info('first', { id: 'x', duration: 0 }));
        const card = document.querySelector('[data-toast="info"]');
        expect(card?.closest('[aria-live="polite"]')).not.toBeNull();
        expect(card?.getAttribute('aria-atomic')).toBe('true');
        act(() => void toast.info('second', { id: 'x', duration: 0 }));
        // The same card with new words: without aria-atomic only the changed words would be announced.
        expect(document.querySelector('[data-toast="info"]')).toBe(card);
        expect(card?.textContent).toContain('second');
    });

    it('moves to the top while a dialog is open', async () => {
        expect(placement()).toBe('bottom');
        const dialog = document.createElement('div');
        dialog.setAttribute('role', 'dialog');
        dialog.setAttribute('data-state', 'open');
        await act(async () => {
            document.body.append(dialog);
            await Promise.resolve();
        });
        expect(placement()).toBe('top');
        await act(async () => {
            dialog.setAttribute('data-state', 'closed');
            await Promise.resolve();
        });
        expect(placement()).toBe('bottom');
        dialog.remove();
    });

    it('keeps a toast with a button and an error through a burst of "done" toasts', () => {
        const ids = ['x', 'e', ...Array.from({ length: 6 }, (_, i) => `d${i}`)];
        act(() => void toast.info('updates found', { id: 'x', duration: 0, action: { label: 'Show', onClick: () => undefined } }));
        act(() => void toast.error('failed', { id: 'e' }));
        for (let i = 0; i < 6; i++) act(() => void toast.success(`done ${i}`, { id: `d${i}` }));
        // Still four at most, in the order they came; the oldest "done" toasts made room.
        const cards = [...document.querySelectorAll('[data-toast]')].map((el) => el.textContent);
        expect(cards).toHaveLength(4);
        expect(cards.some((text) => text?.includes('updates found'))).toBe(true);
        expect(cards).toContain('failed');
        expect(cards.filter((text) => text?.startsWith('done'))).toEqual(['done 4', 'done 5']);
        act(() => ids.forEach((id) => toast.dismiss(id)));
    });

    it('drops the oldest when every toast is one that stays', () => {
        const ids = Array.from({ length: 5 }, (_, i) => `s${i}`);
        for (const [i, id] of ids.entries()) act(() => void toast.info(`sticky ${i}`, { id, duration: 0 }));
        expect(shown()).toEqual(['sticky 1', 'sticky 2', 'sticky 3', 'sticky 4']);
        // One more that goes away by itself does not push a waiting one out.
        act(() => void toast.success('done', { id: 'x' }));
        expect(shown()).toEqual(['sticky 1', 'sticky 2', 'sticky 3', 'sticky 4']);
        act(() => ids.forEach((id) => toast.dismiss(id)));
    });

    it('lets clicks through the stack and is put away by a click on the card', () => {
        const onClick = vi.fn();
        act(() => void toast.info('covering a button', { id: 'x', duration: 0, action: { label: 'Undo', onClick } }));
        const card = document.querySelector<HTMLElement>('[data-toast]');
        // Only the cards take the pointer, never the empty space of the stack around them.
        expect(card?.closest('[data-placement]')?.classList.contains('pointer-events-none')).toBe(true);
        expect(card?.classList.contains('pointer-events-auto')).toBe(true);
        act(() => card?.click());
        expect(shown()).toEqual([]);
        expect(onClick).not.toHaveBeenCalled();

        act(() => void toast.info('again', { id: 'x', duration: 0, action: { label: 'Undo', onClick } }));
        act(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Undo')?.click());
        expect(onClick).toHaveBeenCalledTimes(1);
        expect(shown()).toEqual([]);
    });
});
