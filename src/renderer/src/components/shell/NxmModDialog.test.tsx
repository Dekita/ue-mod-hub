/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/shell/NxmModDialog.test.tsx
*
* Tests that the nxm prompt for a mod cannot be dismissed while its link is being looked at as a
* game config: dismissing tells main the link is not wanted, which uses it up.
*
*/
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import type { NxmRequest } from '@shared/types';
import { createQueryClient, useNxmStore } from '@/data';
import { act, cleanup, render } from '@/test/render';
import { ConfirmHost } from '@/components/ui';
import { NxmPrompt } from './NxmPrompt';

// A link for a game nobody manages: the prompt offers to install it as a game config.
const request: NxmRequest = { token: 'nxm-7', gameSlug: 'lockdownprotocol', modId: 12, fileId: 34, gameId: null, modloaderKind: null, receivedAt: '2026-01-01T00:00:00.000Z' };

afterEach(() => {
    cleanup();
    useNxmStore.setState({ queue: [] });
});

async function flush() {
    for (let i = 0; i < 5; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}
const block = (label: string) => [...document.body.querySelectorAll('button')].find((b) => b.querySelector('.umh-blk-title')?.textContent?.trim() === label) as HTMLButtonElement | undefined;

describe('NxmModDialog while the link is inspected', () => {
    it('ignores Escape and has no close button until the inspection answers', async () => {
        let answer!: (error: unknown) => void;
        const invoke = vi.fn(async (command: string, _args?: unknown) => {
            if (command === 'games.list') return [];
            if (command === 'nxm.inspectGameConfig') return new Promise((_resolve, reject) => (answer = reject));
            return null;
        });
        (window as unknown as { api: unknown }).api = {
            invoke: async (command: string, args?: unknown) => {
                try {
                    return { ok: true, value: await invoke(command, args as never) };
                } catch {
                    return { ok: false, error: { code: 'INVALID_ARGS', message: 'Not a game config' } };
                }
            },
            on: () => () => undefined,
            pathForFile: () => '',
        };
        useNxmStore.setState({ queue: [request] });
        render(
            <QueryClientProvider client={createQueryClient()}>
                <NxmPrompt />
                <ConfirmHost />
            </QueryClientProvider>,
        );
        await flush();
        const escape = () => act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));

        await act(async () => block('Install as Game Config')?.click());
        await flush();
        expect(invoke).toHaveBeenCalledWith('nxm.inspectGameConfig', { token: 'nxm-7' });
        await escape();
        await flush();
        expect(useNxmStore.getState().queue).toHaveLength(1);
        expect(invoke).not.toHaveBeenCalledWith('nxm.dismiss', expect.anything());
        expect(document.body.querySelector('button[aria-label="Close"]')).toBeNull();
        expect(block('Don’t Install')?.disabled).toBe(true);

        // The inspection failed: the link is still there, and the prompt can be dismissed again.
        await act(async () => answer(new Error('no')));
        await flush();
        expect(useNxmStore.getState().queue).toHaveLength(1);
        await escape();
        await flush();
        expect(invoke).toHaveBeenCalledWith('nxm.dismiss', { token: 'nxm-7' });
        expect(useNxmStore.getState().queue).toHaveLength(0);
    });
});
