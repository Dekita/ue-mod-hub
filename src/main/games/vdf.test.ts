import { describe, expect, it } from 'vitest';
import { parseAppManifestInstallDir, parseLibraryFolders, parseRegQueryValue } from './detect';
import { parseVdf, vdfGet } from './vdf';

describe('parseVdf', () => {
    it('parses nested objects, escapes, comments and conditions', () => {
        const parsed = parseVdf(`
            // comment
            "root"
            {
                "path"   "C:\\\\Program Files (x86)\\\\Steam"
                "quote"  "say \\"hi\\""
                unquoted value
                "cond"   "1" [$WIN32]
                "child" { "a" "1" }
            }
        `);
        const root = vdfGet(parsed, 'root');
        expect(root).toEqual({ path: 'C:\\Program Files (x86)\\Steam', quote: 'say "hi"', unquoted: 'value', cond: '1', child: { a: '1' } });
    });

    it('rejects malformed input', () => {
        expect(() => parseVdf('"a" { "b" "c"')).toThrow();
        expect(() => parseVdf('"a" "b" }')).toThrow();
        expect(() => parseVdf('"a')).toThrow();
    });

    it('is safe against prototype keys', () => {
        const parsed = parseVdf('"__proto__" { "polluted" "1" }');
        expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
        expect(vdfGet(parsed, '__proto__')).toEqual({ polluted: '1' });
    });
});

describe('steam files', () => {
    it('reads library folders in the current format', () => {
        const text = `"libraryfolders"
{
    "0" { "path" "C:\\\\Program Files (x86)\\\\Steam" "apps" { "1623730" "123" } }
    "1" { "path" "D:\\\\SteamLibrary" }
}`;
        expect(parseLibraryFolders(text)).toEqual(['C:\\Program Files (x86)\\Steam', 'D:\\SteamLibrary']);
    });

    it('reads library folders in the old format', () => {
        const text = `"LibraryFolders" { "TimeNextStatsReport" "1" "ContentStatsID" "-1" "1" "E:\\\\Games" }`;
        expect(parseLibraryFolders(text)).toEqual(['E:\\Games']);
    });

    it('reads installdir from an app manifest and refuses path-like values', () => {
        expect(parseAppManifestInstallDir(`"AppState" { "appid" "1623730" "installdir" "Palworld" }`)).toBe('Palworld');
        expect(parseAppManifestInstallDir(`"AppState" { "installdir" "..\\\\..\\\\Windows" }`)).toBeNull();
        expect(parseAppManifestInstallDir(`"AppState" { "appid" "1" }`)).toBeNull();
    });

    it('parses reg query output', () => {
        const output = '\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\Wow6432Node\\Valve\\Steam\r\n    InstallPath    REG_SZ    C:\\Program Files (x86)\\Steam\r\n\r\n';
        expect(parseRegQueryValue(output, 'InstallPath')).toBe('C:\\Program Files (x86)\\Steam');
        expect(parseRegQueryValue(output, 'SteamPath')).toBeNull();
    });
});
