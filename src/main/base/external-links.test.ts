/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/base/external-links.test.ts
* 
* Tests for the checks that only allow safe web links and Steam launch links to be opened.
* 
*/
import { describe, expect, it } from 'vitest';
import { checkSteamLaunchLink, checkWebLink } from './external-links';

describe('checkWebLink (renderer and page links)', () => {
    it('allows http(s) links', () => {
        expect(checkWebLink('https://www.nexusmods.com/palworld/mods/1')).toBe('https://www.nexusmods.com/palworld/mods/1');
        expect(checkWebLink('http://example.com')).toBe('http://example.com/');
    });

    it('refuses steam and every other scheme', () => {
        for (const url of ['steam://run/1623730//-dangerous-arg', 'steam://rungameid/1623730', 'steam://openurl/https://x', 'file:///C:/Windows/system32/calc.exe', 'ms-settings:privacy', 'javascript:alert(1)', 'nxm://palworld/mods/1/files/2']) {
            expect(() => checkWebLink(url), url).toThrow(expect.objectContaining({ code: 'FORBIDDEN' }));
        }
        expect(() => checkWebLink('not a url')).toThrow(expect.objectContaining({ code: 'INVALID_ARGS' }));
    });
});

describe('checkSteamLaunchLink (games service)', () => {
    it('allows only rungameid with a numeric app id', () => {
        expect(checkSteamLaunchLink('steam://rungameid/1623730')).toBe('steam://rungameid/1623730');
        for (const url of ['steam://run/1623730//-arg', 'steam://rungameid/1623730//-arg', 'steam://rungameid/abc', 'https://store.steampowered.com']) {
            expect(() => checkSteamLaunchLink(url), url).toThrow(expect.objectContaining({ code: 'FORBIDDEN' }));
        }
    });
});
