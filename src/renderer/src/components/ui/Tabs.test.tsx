/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/ui/Tabs.test.tsx
*
* Tests for the route strip (SegNav): links marked with aria-current instead of tabs without panels,
* and for the single-choice strip (SegTabs): a radio group with one tab stop and arrow keys.
*
*/
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { act, cleanup, render } from '@/test/render';
import { useState } from 'react';
import { SegNav, SegTabs } from './Tabs';

afterEach(cleanup);

function Where() {
    return <output data-testid="where">{useLocation().pathname}</output>;
}

const items = [
    { value: 'installed', label: 'Installed', to: '/mods/installed' },
    { value: 'cache', label: 'Downloaded', to: '/mods/cache' },
] as const;

describe('SegNav', () => {
    it('renders a nav of links with the current one marked, and no tabs', () => {
        render(
            <MemoryRouter initialEntries={['/mods/installed']}>
                <SegNav aria-label="Mods views" value="installed" items={items} />
            </MemoryRouter>,
        );
        const nav = document.body.querySelector('nav[aria-label="Mods views"]');
        expect(nav).not.toBeNull();
        expect(document.body.querySelector('[role="tab"], [role="tablist"]')).toBeNull();
        const links = [...(nav?.querySelectorAll('a') ?? [])];
        expect(links.map((a) => a.getAttribute('href'))).toEqual(['/mods/installed', '/mods/cache']);
        expect(links.map((a) => a.getAttribute('aria-current'))).toEqual(['page', null]);
        // The active cell keeps the segmented strip's active look.
        expect(links[0]?.dataset.state).toBe('active');
    });

    it('marks nothing current for an empty value and navigates only when a cell is activated', async () => {
        const onNavigate = vi.fn();
        render(
            <MemoryRouter initialEntries={['/mods/installed']}>
                <SegNav aria-label="Mods views" value="" items={items} onNavigate={onNavigate} />
                <Where />
            </MemoryRouter>,
        );
        expect(document.body.querySelector('[aria-current]')).toBeNull();
        const cache = [...document.body.querySelectorAll('a')].find((a) => a.textContent === 'Downloaded');
        // Focus alone (what arrow keys did with tabs) changes nothing.
        await act(async () => cache?.focus());
        expect(document.body.querySelector('[data-testid="where"]')?.textContent).toBe('/mods/installed');
        await act(async () => cache?.click());
        expect(onNavigate).toHaveBeenCalledWith('cache', expect.anything());
        expect(document.body.querySelector('[data-testid="where"]')?.textContent).toBe('/mods/cache');
    });
});

type Level = 'all' | 'info' | 'warn' | 'error';
const levels = [
    { value: 'all', label: 'All' },
    { value: 'info', label: 'Info' },
    { value: 'warn', label: 'Warn', disabled: true },
    { value: 'error', label: 'Error' },
] as const;

function Levels({ onChange }: { onChange?: (value: Level) => void }) {
    const [level, setLevel] = useState<Level>('all');
    return (
        <SegTabs<Level>
            aria-label="Log level"
            value={level}
            items={levels}
            onValueChange={(value) => {
                setLevel(value);
                onChange?.(value);
            }}
        />
    );
}

describe('SegTabs', () => {
    const radios = () => [...document.body.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    const state = () => radios().map((r) => `${r.textContent}:${r.getAttribute('aria-checked')}:${r.tabIndex}`);
    const press = (key: string) => act(async () => void document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));

    it('is a radio group, not tabs pointing at panels that do not exist', () => {
        render(<Levels />);
        expect(document.body.querySelector('[role="radiogroup"]')?.getAttribute('aria-label')).toBe('Log level');
        expect(document.body.querySelector('[role="tab"], [role="tablist"], [aria-controls]')).toBeNull();
        // One tab stop: the checked cell. It keeps the strip's active look.
        expect(state()).toEqual(['All:true:0', 'Info:false:-1', 'Warn:false:-1', 'Error:false:-1']);
        expect(radios().map((r) => r.dataset.state)).toEqual(['active', 'inactive', 'inactive', 'inactive']);
        expect(radios().every((r) => r.classList.contains('umh-seg-cell'))).toBe(true);
    });

    it('moves and selects with the arrow keys, skipping disabled cells and wrapping; Home and End jump', async () => {
        const onChange = vi.fn();
        render(<Levels onChange={onChange} />);
        await act(async () => radios()[0]?.focus());
        await press('ArrowRight');
        expect(state()).toEqual(['All:false:-1', 'Info:true:0', 'Warn:false:-1', 'Error:false:-1']);
        expect(document.activeElement?.textContent).toBe('Info');
        await press('ArrowDown');
        expect(document.activeElement?.textContent).toBe('Error');
        await press('ArrowRight');
        expect(document.activeElement?.textContent).toBe('All');
        await press('End');
        expect(document.activeElement?.textContent).toBe('Error');
        await press('ArrowLeft');
        expect(document.activeElement?.textContent).toBe('Info');
        await press('Home');
        expect(state()[0]).toBe('All:true:0');
        expect(onChange.mock.calls.map((c) => c[0])).toEqual(['info', 'error', 'all', 'error', 'info', 'all']);
    });

    it('selects on click and does not report the value it already has', async () => {
        const onChange = vi.fn();
        render(<Levels onChange={onChange} />);
        await act(async () => radios()[0]?.click());
        expect(onChange).not.toHaveBeenCalled();
        await act(async () => radios()[3]?.click());
        expect(onChange).toHaveBeenCalledWith('error');
        expect(state()[3]).toBe('Error:true:0');
    });
});
