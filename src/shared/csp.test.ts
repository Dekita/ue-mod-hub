/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/shared/csp.test.ts
*
* Tests for the content security policy's picture sources: the app's own files and Nexus Mods,
* nothing else.
*
*/
import { describe, expect, it } from 'vitest';
import { IMAGE_HOST, contentSecurityPolicy } from './csp';

const directive = (csp: string, name: string): string[] =>
    csp
        .split('; ')
        .map((part) => part.split(' '))
        .find(([first]) => first === name)
        ?.slice(1) ?? [];

describe('contentSecurityPolicy img-src', () => {
    it('lets pictures load from the app itself and from Nexus Mods over https only', () => {
        expect(directive(contentSecurityPolicy(undefined), 'img-src')).toEqual(["'self'", 'app:', 'data:', `https://${IMAGE_HOST}`, `https://*.${IMAGE_HOST}`]);
        expect(IMAGE_HOST).toBe('nexusmods.com');
    });

    it('names no scheme-wide remote source, in production or with a dev server', () => {
        for (const csp of [contentSecurityPolicy(undefined), contentSecurityPolicy('http://localhost:5173')]) {
            const sources = directive(csp, 'img-src');
            for (const open of ['https:', 'http:', '*', 'blob:']) expect(sources, open).not.toContain(open);
        }
        expect(directive(contentSecurityPolicy('http://localhost:5173'), 'img-src')).toEqual(directive(contentSecurityPolicy(undefined), 'img-src'));
    });
});
