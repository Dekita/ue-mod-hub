// @vitest-environment jsdom
/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/shell/Footer.test.tsx
*
* Tests for the user count in the footer: counting, counted, and nothing to show.
*
*/
import { afterEach, describe, expect, it } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { createQueryClient } from '@/data';
import { act, cleanup, render } from '@/test/render';
import { Footer } from './Footer';

async function start() {
    let answer: (count: number | null) => void = () => undefined;
    const count = new Promise<number | null>((resolve) => (answer = resolve));
    (window as unknown as { api: unknown }).api = {
        invoke: async (command: string) => ({ ok: true, value: command === 'app.userCount' ? await count : null }),
        on: () => () => undefined,
        pathForFile: () => '',
    };
    render(
        <QueryClientProvider client={createQueryClient()}>
            <MemoryRouter>
                <Footer />
            </MemoryRouter>
        </QueryClientProvider>,
    );
    const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));
    await settle();
    return async (value: number | null) => {
        answer(value);
        await settle();
    };
}

afterEach(cleanup);

describe('Footer user count', () => {
    it('says it is counting only until the count arrives', async () => {
        const reply = await start();
        expect(document.body.textContent).toContain('Counting users');
        await reply(12);
        expect(document.body.textContent).toContain('12 Users Today!');
        expect(document.body.textContent).not.toContain('Counting users');
    });

    it('shows nothing when the count is off or could not be reached', async () => {
        const reply = await start();
        await reply(null);
        expect(document.body.textContent).not.toContain('Counting users');
        expect(document.body.textContent).not.toContain('Users Today');
    });
});
