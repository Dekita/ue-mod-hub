/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/modloader/ini.test.ts
* 
* Tests for the line-preserving INI parser and editor used for UE4SS settings.
* 
*/
import { describe, expect, it } from 'vitest';
import { parseIni, splitSettingKey, updateIni } from './ini';

const SAMPLE = [
    '[Overrides]',
    '; Path to the Mods folder',
    'ModsFolderPath =',
    '',
    '[General]',
    'EnableHotReloadSystem = 1',
    '; comment = not a key',
    'bUseUObjectArrayCache = true',
    'SomethingUnknown',
    '',
    '[Debug]',
    'ConsoleEnabled = 0',
    'EnableHotReloadSystem = 7',
    '',
].join('\r\n');

describe('parseIni', () => {
    it('parses sections and keys, ignoring comments and junk', () => {
        expect(parseIni(SAMPLE)).toEqual({
            Overrides: { ModsFolderPath: '' },
            General: { EnableHotReloadSystem: '1', bUseUObjectArrayCache: 'true' },
            Debug: { ConsoleEnabled: '0', EnableHotReloadSystem: '7' },
        });
    });
});

describe('parseIni and hostile section names', () => {
    it('treats [__proto__] and [constructor] as plain section names without touching Object.prototype', () => {
        const parsed = parseIni('[__proto__]\npolluted = yes\n[constructor]\nprototype = x\n[General]\n__proto__ = y\n');
        expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
        expect(Object.prototype).not.toHaveProperty('polluted');
        expect(Object.keys(parsed)).toEqual(['__proto__', 'constructor', 'General']);
        expect(parsed['__proto__']).toEqual({ polluted: 'yes' });
        expect(parsed['constructor']).toEqual({ prototype: 'x' });
        expect(Object.keys(parsed['General'] ?? {})).toEqual(['__proto__']);
        expect(Object.getPrototypeOf(parsed)).toBeNull();
    });
});

describe('updateIni', () => {
    it('changes only the key in the addressed section and keeps everything else', () => {
        const next = updateIni(SAMPLE, { 'General.EnableHotReloadSystem': 0, 'General.bUseUObjectArrayCache': false });
        expect(next).toBe(SAMPLE.replace('EnableHotReloadSystem = 1', 'EnableHotReloadSystem = 0').replace('bUseUObjectArrayCache = true', 'bUseUObjectArrayCache = false'));
        // Same key in [Debug] untouched (the old regex helper was section-unaware).
        expect(parseIni(next)['Debug']?.['EnableHotReloadSystem']).toBe('7');
    });

    it('matches sections and keys case-insensitively and keeps spacing', () => {
        const next = updateIni('[debug]\n  consoleenabled=0  \n', { 'Debug.ConsoleEnabled': 1 });
        expect(next).toBe('[debug]\n  consoleenabled=1  \n');
    });

    it('adds missing keys after the last key of their section, and missing sections at the end', () => {
        const next = updateIni(SAMPLE, { 'Overrides.New': 'x', 'Brand.New': true });
        const lines = next.split('\r\n');
        expect(lines.slice(0, 4)).toEqual(['[Overrides]', '; Path to the Mods folder', 'ModsFolderPath =', 'New = x']);
        expect(lines.slice(-3)).toEqual(['[Brand]', 'New = true', '']);
        expect(parseIni(next)['Brand']).toEqual({ New: 'true' });
    });

    it('preserves a BOM and missing trailing newline', () => {
        expect(updateIni('\uFEFF[A]\nk = 1', { 'A.k': 2 })).toBe('\uFEFF[A]\nk = 2');
    });

    it('refuses values with line breaks and malformed names', () => {
        expect(() => updateIni(SAMPLE, { 'General.X': 'a\n[Evil]' })).toThrow(/line breaks/);
        expect(() => splitSettingKey('NoDot')).toThrow();
        expect(() => splitSettingKey('.Key')).toThrow();
    });
});
