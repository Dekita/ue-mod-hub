/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/nexus/NexusKeyForm.test.tsx
* 
* Tests that the Nexus API key form does not leave the key behind in the mutation cache.
* 
*/
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { createQueryClient } from '@/data';
import { act, cleanup, render } from '@/test/render';
import { NexusKeyForm } from './NexusKeyForm';

afterEach(cleanup);

async function flush() {
    for (let i = 0; i < 5; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}

describe('NexusKeyForm', () => {
    it('drops the saved key from the mutation cache', async () => {
        const invoke = vi.fn(async () => ({ ok: true, value: { hasKey: true, account: null, rateLimits: null } }));
        (window as unknown as { api: unknown }).api = { invoke, on: () => () => undefined, pathForFile: () => '' };
        const client = createQueryClient();
        const onSaved = vi.fn();
        const { container } = render(
            <QueryClientProvider client={client}>
                <NexusKeyForm onSaved={onSaved} />
            </QueryClientProvider>,
        );
        const input = container.querySelector('input')!;
        act(() => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, 'secret-key-123');
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await act(async () => container.querySelector('form')!.requestSubmit());
        await flush();
        expect(invoke).toHaveBeenCalledWith('nexus.setApiKey', { key: 'secret-key-123' });
        expect(onSaved).toHaveBeenCalled();
        const variables = client.getMutationCache().getAll().map((m) => m.state.variables);
        expect(JSON.stringify(variables)).not.toContain('secret-key-123');
    });
});
