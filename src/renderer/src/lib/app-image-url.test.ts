/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/lib/app-image-url.test.ts
*
* Tests for the one rule of what an <img> may load (the same list as the CSP's img-src).
*
*/
// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { appImageUrl, nexusImageUrl } from './safe-url';

describe('appImageUrl', () => {
    it('allows what the CSP img-src allows: Nexus Mods, the app’s own files and data: pictures', () => {
        expect(appImageUrl('https://staticdelivery.nexusmods.com/mods/1/a.png')).toBe('https://staticdelivery.nexusmods.com/mods/1/a.png');
        expect(appImageUrl('app://game-art/palworld/card.webp?v=1')).toBe('app://game-art/palworld/card.webp?v=1');
        expect(appImageUrl('/img/mod-unavailable.webp')).toBe('/img/mod-unavailable.webp');
        expect(appImageUrl('data:image/webp;base64,AAAA')).toBe('data:image/webp;base64,AAAA');
    });

    it('refuses every other site and scheme', () => {
        for (const url of ['https://example.com/a.png', 'http://staticdelivery.nexusmods.com/a.png', 'https://nexusmods.com.evil.net/a.png', 'javascript:alert(1)', 'data:text/html,<b>x</b>', 'file:///c:/a.png', 'blob:https://x/1', '//example.com/a.png', '']) {
            expect(appImageUrl(url), url).toBeNull();
        }
    });

    it('agrees with nexusImageUrl on every remote picture', () => {
        for (const url of ['https://images.nexusmods.com/a.png', 'https://nexusmods.com/a.png', 'https://example.com/a.png', 'https://evilnexusmods.com/a.png']) {
            expect(appImageUrl(url), url).toBe(nexusImageUrl(url));
        }
    });
});
