/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/catalog/art-route.test.ts
* 
* Tests for serving game art over app://game-art, including missing, hidden and non-GET requests.
* 
*/
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appSchemeRouter } from '../../base/app-scheme';
import { makeTempDir, writeTree } from '../../testing/fake-core';
import { serveGameArt } from './art-route';
import type { ArtFile } from './loader';

let temp: { dir: string; cleanup: () => void };
let files: Map<string, ArtFile>;
const lookup = (key: string, name: string) => (key === 'foo' ? (files.get(name) ?? null) : null);
const get = (url: string, method = 'GET') => serveGameArt({ url, method }, lookup);

beforeEach(() => {
    temp = makeTempDir('art');
    writeTree(temp.dir, { 'foo/card.webp': 'CARD', 'foo/my bg.png': 'BG', 'foo/secret.webp': 'NO' });
    files = new Map([
        ['card.webp', { path: join(temp.dir, 'foo', 'card.webp'), contentType: 'image/webp', sizeBytes: 4, mtimeMs: 1 }],
        ['my bg.png', { path: join(temp.dir, 'foo', 'my bg.png'), contentType: 'image/png', sizeBytes: 2, mtimeMs: 1 }],
    ]);
});
afterEach(() => temp.cleanup());

describe('serveGameArt', () => {
    it('serves registered images with type, nosniff and long caching', async () => {
        const response = await get('app://game-art/foo/card.webp?v=123');
        expect(response.status).toBe(200);
        expect(await response.text()).toBe('CARD');
        expect(response.headers.get('content-type')).toBe('image/webp');
        expect(response.headers.get('x-content-type-options')).toBe('nosniff');
        expect(response.headers.get('cache-control')).toMatch(/max-age=31536000/);
        expect(await (await get('app://game-art/foo/my%20bg.png')).text()).toBe('BG');
        expect((await get('app://game-art/foo/card.webp', 'HEAD')).status).toBe(200);
    });

    it('refuses anything that was not registered', async () => {
        for (const url of [
            'app://game-art/foo/secret.webp',
            'app://game-art/bar/card.webp',
            'app://game-art/foo/../bar/card.webp',
            'app://game-art/foo/..%2Fsecret.webp',
            'app://game-art/foo/sub/card.webp',
            'app://game-art/foo/%E0%A4%A',
            'app://game-art/Foo/card.webp',
            'app://renderer/foo/card.webp',
        ]) {
            expect((await get(url)).status, url).toBe(404);
        }
        expect((await get('app://game-art/foo/card.webp', 'POST')).status).toBe(405);
    });

    it('404s when a registered file has since been deleted', async () => {
        files.set('gone.webp', { path: join(temp.dir, 'foo', 'gone.webp'), contentType: 'image/webp', sizeBytes: 1, mtimeMs: 1 });
        expect((await get('app://game-art/foo/gone.webp')).status).toBe(404);
    });
});

describe('appSchemeRouter', () => {
    it('dispatches on host and 404s unknown hosts or failing handlers', async () => {
        const route = appSchemeRouter({
            'game-art': async () => new Response('art'),
            broken: async () => {
                throw new Error('boom');
            },
        });
        expect(await (await route(new Request('app://game-art/x/y.webp'))).text()).toBe('art');
        expect((await route(new Request('app://renderer/index.html'))).status).toBe(404);
        expect((await route(new Request('app://broken/'))).status).toBe(404);
        expect((await route(new Request('app://constructor/'))).status).toBe(404);
    });
});
