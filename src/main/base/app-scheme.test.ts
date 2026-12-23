/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/base/app-scheme.test.ts
*
* Tests for the app:// host router: only the hosts it was given answer, whatever the URL looks like.
*
*/
import { describe, expect, it, vi } from 'vitest';
import { appSchemeRouter } from './app-scheme';

const req = (url: string): Request => ({ url }) as Request;

describe('appSchemeRouter', () => {
    it('routes by exact host and passes the request through', async () => {
        const renderer = vi.fn(async () => new Response('ui'));
        const art = vi.fn(async () => new Response('art'));
        const route = appSchemeRouter({ renderer, 'game-art': art });
        const request = req('app://renderer/index.html');
        expect(await (await route(request)).text()).toBe('ui');
        expect(renderer).toHaveBeenCalledWith(request);
        expect(await (await route(req('app://game-art/foo/card.webp'))).text()).toBe('art');
        expect(art).toHaveBeenCalledTimes(1);
    });

    it('404s hosts it was not given, including names every object inherits', async () => {
        const handler = vi.fn(async () => new Response('ui'));
        const route = appSchemeRouter({ renderer: handler });
        for (const url of [
            'app://other/',
            'app://renderer.evil/',
            'app://sub.renderer/',
            'app://renderer:8080/index.html',
            'app://user@other/',
            'app://__proto__/',
            'app://constructor/',
            'app://tostring/',
            'app://hasownproperty/',
            'app:///index.html',
            'app:index.html',
        ]) {
            expect((await route(req(url))).status, url).toBe(404);
        }
        expect(handler).not.toHaveBeenCalled();
    });

    it('404s a URL that does not parse and a host listed without a handler', async () => {
        const route = appSchemeRouter({ renderer: undefined });
        expect((await route(req('not a url'))).status).toBe(404);
        expect((await route(req(''))).status).toBe(404);
        expect((await route(req('app://renderer/'))).status).toBe(404);
    });

    it('turns a handler that throws or rejects into a 404 without the error text', async () => {
        const route = appSchemeRouter({
            throws: () => {
                throw new Error('C:\\secret\\path');
            },
            rejects: async () => Promise.reject(new Error('C:\\secret\\path')),
        });
        for (const url of ['app://throws/', 'app://rejects/']) {
            const response = await route(req(url));
            expect(response.status).toBe(404);
            expect(await response.text()).toBe('Not found');
        }
    });
});
