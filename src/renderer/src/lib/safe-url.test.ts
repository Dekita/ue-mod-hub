/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/lib/safe-url.test.ts
* 
* Tests for the URL policy that allows only safe http and https links and https images.
* 
*/
import { describe, expect, it } from 'vitest';
import { safeImageUrl, safeLinkUrl, youtubeId } from './safe-url';

describe('safeLinkUrl', () => {
    it.each([
        ['https://www.nexusmods.com/palworld', 'https://www.nexusmods.com/palworld'],
        ['http://example.com', 'http://example.com/'],
        ['  https://example.com/a?b=c  ', 'https://example.com/a?b=c'],
        ['//cdn.example.com/x', 'https://cdn.example.com/x'],
        ['www.example.com', 'https://www.example.com/'],
    ])('accepts %s', (input, expected) => {
        expect(safeLinkUrl(input)).toBe(expected);
    });

    it.each([
        'javascript:alert(1)',
        'JAVASCRIPT:alert(1)',
        ' javascript:alert(1)',
        'java\tscript:alert(1)',
        'java\nscript:alert(1)',
        'data:text/html,<script>alert(1)</script>',
        'file:///C:/Windows/System32/calc.exe',
        'vbscript:msgbox(1)',
        'blob:https://x.com/uuid',
        '/relative/path',
        'relative',
        '#hash',
        'steam://run/123',
        'https://user:pw@example.com',
        'https://',
        '',
        `https://exa${String.fromCharCode(0x202e)}mple.com`,
        'x'.repeat(3000),
    ])('refuses %s', (input) => {
        expect(safeLinkUrl(input)).toBeNull();
    });
});

describe('safeImageUrl', () => {
    it('only allows https', () => {
        expect(safeImageUrl('https://a.com/x.png')).toBe('https://a.com/x.png');
        expect(safeImageUrl('http://a.com/x.png')).toBeNull();
        expect(safeImageUrl('data:image/png;base64,AAAA')).toBeNull();
        expect(safeImageUrl('javascript:alert(1)')).toBeNull();
    });
});

describe('youtubeId', () => {
    it('extracts ids from ids and URLs', () => {
        expect(youtubeId('dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
        expect(youtubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
        expect(youtubeId('https://youtu.be/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
        expect(youtubeId('"><script>')).toBeNull();
        expect(youtubeId('https://evil.com/watch?v=dQw4w9WgXcQ')).toBeNull();
    });
});
