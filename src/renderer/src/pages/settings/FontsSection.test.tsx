// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@/test/render';
import type * as FontsModule from '@/theme/fonts';
import { FontPicker } from './FontsSection';

// jsdom has no canvas: pretend Verdana and "Comic Neue" are installed and everything else isn't.
vi.mock('@/theme/fonts', async (importOriginal) => ({
    ...(await importOriginal<typeof FontsModule>()),
    isFontInstalled: (family: string) => family === 'Verdana' || family === 'Comic Neue',
}));

afterEach(cleanup);

const tiles = (root: HTMLElement) => [...root.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
const tile = (root: HTMLElement, label: string) => tiles(root).find((b) => b.querySelector('span')?.textContent === label);

function type(input: HTMLInputElement, value: string) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
        setter.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });
}

describe('FontPicker', () => {
    it('shows each available font in its own font, and hides missing ones', () => {
        const { container } = render(<FontPicker role="text" value="lexend" sample="Launch Stellar Blade — With Installed Mods!" onPick={vi.fn()} />);
        const labels = tiles(container).map((b) => b.querySelector('span')?.textContent);
        expect(labels).toEqual(['Lexend', 'Source Sans 3', 'Lexend Deca', 'Atkinson Hyperlegible', 'Nunito', 'System default', 'Verdana', 'Custom…']);
        expect(tile(container, 'Verdana')!.querySelector('span')!.style.fontFamily).toContain('Verdana');
        expect(tile(container, 'Verdana')!.textContent).toContain('Launch Stellar Blade — With Installed Mods!');
        expect(tile(container, 'Lexend')!.getAttribute('aria-checked')).toBe('true');
        expect(tile(container, 'Verdana')!.getAttribute('aria-checked')).toBe('false');
        expect(tile(container, 'Nunito')!.textContent).toContain('Comes with');
    });

    it('offers "Same as text font" and Lexend Zetta for headings only', () => {
        const heading = render(<FontPicker role="heading" value="same" sample="UE Mod Hub" onPick={vi.fn()} />).container;
        const labels = tiles(heading).map((b) => b.querySelector('span')?.textContent);
        expect(labels.slice(0, 3)).toEqual(['Same as text font', 'Lexend', 'Lexend Zetta']);
        expect(tile(heading, 'Same as text font')!.getAttribute('aria-checked')).toBe('true');
        cleanup();
        const text = render(<FontPicker role="text" value="lexend" sample="x" onPick={vi.fn()} />).container;
        expect(tile(text, 'Lexend Zetta')).toBeUndefined();
        expect(tile(text, 'Same as text font')).toBeUndefined();
    });

    it('picks a preset', () => {
        const onPick = vi.fn();
        const { container } = render(<FontPicker role="text" value="lexend" sample="x" onPick={onPick} />);
        act(() => tile(container, 'Verdana')!.click());
        expect(onPick).toHaveBeenCalledWith('verdana');
    });

    it('validates a custom name, says when it is missing, and picks it', () => {
        const onPick = vi.fn();
        const { container } = render(<FontPicker role="text" value="lexend" sample="x" onPick={onPick} />);
        act(() => tile(container, 'Custom…')!.click());
        const input = container.querySelector<HTMLInputElement>('input')!;
        const use = () => [...container.querySelectorAll('button')].find((b) => b.textContent === 'Use Font')!;

        type(input, 'Comic Neue; }');
        expect(container.textContent).toContain('Use letters, numbers, spaces, - and _ only');
        expect(use().disabled).toBe(true);

        type(input, 'Nope Font');
        expect(container.textContent).toContain('Not found on this PC — using the default instead');

        type(input, '  Comic   Neue ');
        expect(container.textContent).toContain('Found on this PC');
        act(() => use().click());
        expect(onPick).toHaveBeenCalledWith('custom:Comic Neue');
    });

    it('shows a saved custom font as the selected custom tile', () => {
        const { container } = render(<FontPicker role="text" value="custom:Comic Neue" sample="x" onPick={vi.fn()} />);
        const custom = tile(container, 'Comic Neue')!;
        expect(custom.getAttribute('aria-checked')).toBe('true');
        expect(custom.querySelector('span')!.style.fontFamily).toContain('Comic Neue');
        expect(container.querySelector<HTMLInputElement>('input')!.value).toBe('Comic Neue');
    });
});
