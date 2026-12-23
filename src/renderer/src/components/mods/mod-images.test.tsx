/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/mod-images.test.tsx
*
* Tests that mod pictures, the viewer's preloads and the footer avatar load from Nexus Mods only.
*
*/
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { NexusImage, NexusState } from '@shared/types';
import { createQueryClient, queryKeys } from '@/data';
import { Footer } from '@/components/shell/Footer';
import { act, cleanup, render } from '@/test/render';
import { Lightbox } from './gallery/Lightbox';
import { ModArt } from './ModArt';

const NEXUS = 'https://staticdelivery.nexusmods.com/mods/1/images/a.png';
const ELSEWHERE = 'https://tracker.example.com/pixel.png';

beforeEach(() => {
    (window as unknown as { api: unknown }).api = { invoke: async () => ({ ok: true, value: null }), on: () => () => undefined, pathForFile: () => '' };
});
afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

const sources = () => [...document.body.querySelectorAll('img')].map((img) => img.getAttribute('src'));

describe('Nexus-only images', () => {
    it('ModArt shows a Nexus picture and the fallback tile for any other host', () => {
        render(<ModArt url={NEXUS} />);
        expect(sources()).toEqual([NEXUS]);
        cleanup();
        render(<ModArt url={ELSEWHERE} blurredUrl={ELSEWHERE} blurred />);
        expect(sources()).toEqual([]);
    });

    it('the lightbox preloads its neighbours only from Nexus', async () => {
        const loaded: string[] = [];
        vi.stubGlobal(
            'Image',
            class {
                referrerPolicy = '';
                set src(value: string) {
                    loaded.push(value);
                }
            },
        );
        const image = (url: string): NexusImage => ({ url, thumbUrl: url, largeUrl: url, blurredThumbUrl: null, blurredLargeUrl: null, title: '', before: null });
        render(<Lightbox images={[image(NEXUS), image(ELSEWHERE), image(`${NEXUS}?2`)]} index={0} onIndexChange={() => undefined} modName="Mod" />);
        await act(async () => undefined);
        expect(loaded).toEqual([`${NEXUS}?2`]);
    });

    it('the footer avatar falls back to the initial for a picture that is not on Nexus', async () => {
        const show = async (avatarUrl: string) => {
            const client = createQueryClient();
            const state = { hasKey: true, account: { userId: 1, name: 'Dek', isPremium: false, isSupporter: false, avatarUrl }, rateLimits: null } as unknown as NexusState;
            client.setQueryData(queryKeys.command('nexus.state'), state);
            render(
                <QueryClientProvider client={client}>
                    <MemoryRouter>
                        <Footer />
                    </MemoryRouter>
                </QueryClientProvider>,
            );
            await act(async () => undefined);
        };
        await show('https://avatars.nexusmods.com/1/100.jpg');
        expect(sources()).toEqual(['https://avatars.nexusmods.com/1/100.jpg']);
        cleanup();
        await show(ELSEWHERE);
        expect(sources()).toEqual([]);
        expect(document.body.querySelector('footer a')?.textContent).toContain('D');
    });
});
