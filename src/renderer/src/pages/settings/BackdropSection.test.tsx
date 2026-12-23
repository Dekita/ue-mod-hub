/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/settings/BackdropSection.test.tsx
*
* Tests for the "other games" disclosure of the background picker: it says whether it is open, and
* names the list it controls only while that list is in the page.
*
*/
// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { createQueryClient } from '@/data';
import { CATALOG, DEFAULT_SETTINGS, initialGames } from '@/lib/mock-data';
import { act, cleanup, render } from '@/test/render';
import { BackdropSection } from './BackdropSection';

// The strength slider measures itself.
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
};

afterEach(cleanup);

async function flush() {
    for (let i = 0; i < 6; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}

describe('BackdropSection', () => {
    it('points the disclosure at the other games’ list only while it is shown', async () => {
        const games = initialGames();
        const values: Record<string, unknown> = { 'settings.get': { ...DEFAULT_SETTINGS, activeGameId: games[0]?.id ?? null }, 'games.list': games, 'games.catalog': CATALOG };
        (window as unknown as { api: unknown }).api = { invoke: async (command: string) => ({ ok: true, value: values[command] ?? null }), on: () => () => undefined, pathForFile: () => '' };
        render(
            <QueryClientProvider client={createQueryClient()}>
                <BackdropSection />
            </QueryClientProvider>,
        );
        await flush();
        const toggle = document.body.querySelector<HTMLButtonElement>('button[aria-expanded]');
        expect(toggle).not.toBeNull();
        expect(toggle?.getAttribute('aria-expanded')).toBe('false');
        // Collapsed, the list is not in the page: nothing to point at.
        expect(document.getElementById('background-others')).toBeNull();
        expect(toggle?.hasAttribute('aria-controls')).toBe(false);

        await act(async () => toggle?.click());
        expect(toggle?.getAttribute('aria-expanded')).toBe('true');
        expect(toggle?.getAttribute('aria-controls')).toBe('background-others');
        expect(document.getElementById('background-others')).not.toBeNull();
    });
});
