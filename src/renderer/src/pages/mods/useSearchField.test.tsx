/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/mods/useSearchField.test.tsx
* 
* Tests for the search field hook that mirrors its text into the URL query parameter.
* 
*/
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import type { NavigateFunction } from 'react-router-dom';
import { act, cleanup, render } from '@/test/render';
import { useSearchField } from './useSearchField';

let navigate: NavigateFunction;
let state: { input: string; setInput: (v: string) => void; query: string; search: string };

function Probe() {
    const [input, setInput, query] = useSearchField('q', 50);
    navigate = useNavigate();
    state = { input, setInput, query, search: useLocation().search };
    return null;
}

afterEach(() => {
    cleanup();
    vi.useRealTimers();
});

describe('useSearchField', () => {
    it('writes the typed text to the URL and follows the URL on Back', async () => {
        vi.useFakeTimers();
        render(
            <MemoryRouter initialEntries={['/mods?q=first']}>
                <Probe />
            </MemoryRouter>,
        );
        expect(state.input).toBe('first');
        act(() => void navigate('/mods?q=second'));
        expect(state.input).toBe('second');
        expect(state.query).toBe('second');

        act(() => state.setInput('third'));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(60);
        });
        expect(state.search).toBe('?q=third');

        // Back to the first entry: the box shows its search again (it used to keep "third").
        act(() => void navigate(-1));
        expect(state.query).toBe('first');
        expect(state.input).toBe('first');
        await act(async () => {
            await vi.advanceTimersByTimeAsync(60);
        });
        expect(state.search).toBe('?q=first');
    });

    it('clears the box when a link leaves the search', () => {
        render(
            <MemoryRouter initialEntries={['/mods?q=abc']}>
                <Probe />
            </MemoryRouter>,
        );
        act(() => void navigate('/mods'));
        expect(state.input).toBe('');
        expect(state.query).toBe('');
    });
});
