/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/ModDetailsNav.test.tsx
*
* Tests for stepping through mods with ← / → in the details dialog: the keys step from the dialog
* itself, and stay with a field or with whatever is open on top of it (a nested dialog).
*
*/
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Dialog } from '@/components/ui';
import { ExternalImagePlaceholder } from '@/components/safe/ExternalImagePlaceholder';
import { act, cleanup, render } from '@/test/render';
import { useDetailsStepping } from './ModDetailsNav';

// Focus lands on a control with a tooltip, which measures itself.
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
};

const onPrevious = vi.fn();
const onNext = vi.fn();

function Details() {
    const { onKeyDown, navButtons } = useDetailsStepping({ index: 1, count: 3, onPrevious, onNext }, 5);
    return (
        <Dialog open onOpenChange={() => undefined} title="Details" headerActions={navButtons} onKeyDown={onKeyDown}>
            <p data-testid="body" tabIndex={0}>
                body
            </p>
            <input aria-label="search" />
            <ExternalImagePlaceholder images={[{ host: 'i.imgur.com', href: null }]} pageUrl={null} />
        </Dialog>
    );
}

const press = (target: Element | null | undefined, key: string) => act(async () => void target?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
const buttonNamed = (text: string) => [...document.body.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);

afterEach(() => {
    cleanup();
    onPrevious.mockClear();
    onNext.mockClear();
});

describe('details stepping', () => {
    it('steps with the arrow keys pressed in the dialog', async () => {
        render(<Details />);
        await press(document.querySelector('[data-testid="body"]'), 'ArrowRight');
        await press(document.querySelector('[data-testid="body"]'), 'ArrowLeft');
        expect(onNext).toHaveBeenCalledTimes(1);
        expect(onPrevious).toHaveBeenCalledTimes(1);
    });

    it('does not step when a modifier is held', async () => {
        render(<Details />);
        const body = document.querySelector('[data-testid="body"]');
        for (const modifier of ['shiftKey', 'ctrlKey', 'altKey', 'metaKey'] as const) {
            await act(async () => void body?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true, [modifier]: true })));
            await act(async () => void body?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true, [modifier]: true })));
        }
        expect(onNext).not.toHaveBeenCalled();
        expect(onPrevious).not.toHaveBeenCalled();
    });

    it('leaves the arrow keys to a field', async () => {
        render(<Details />);
        await press(document.querySelector('input'), 'ArrowRight');
        expect(onNext).not.toHaveBeenCalled();
    });

    it('does not step while another dialog is open on top', async () => {
        render(<Details />);
        await act(async () => buttonNamed('Why?')?.click());
        const dialogs = [...document.querySelectorAll('[role="dialog"]')];
        expect(dialogs).toHaveLength(2);
        const nested = dialogs[1];
        await press(nested, 'ArrowRight');
        await press(nested?.querySelector('button'), 'ArrowLeft');
        expect(onNext).not.toHaveBeenCalled();
        expect(onPrevious).not.toHaveBeenCalled();
    });
});
