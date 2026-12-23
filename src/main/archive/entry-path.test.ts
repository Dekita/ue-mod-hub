/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/archive/entry-path.test.ts
* 
* Tests for checkEntryPath, which normalizes and rejects unsafe archive entry paths.
* 
*/
import { describe, expect, it } from 'vitest';
import { checkEntryPath, normalizeEntries } from './entry-path';
import { parseSltListing } from './sevenzip';

describe('checkEntryPath', () => {
    it.each([
        ['Mod/Content/Paks/a.pak', 'Mod/Content/Paks/a.pak'],
        ['Mod\\Scripts\\main.lua', 'Mod/Scripts/main.lua'],
        ['./a//b/./c.txt', 'a/b/c.txt'],
        ['dir/', 'dir'],
        ['~mods/x.pak', '~mods/x.pak'],
    ])('accepts %s', (raw, expected) => {
        expect(checkEntryPath(raw, 'win32')).toEqual({ ok: true, path: expected });
    });

    it.each([
        ['../evil.txt', '".."'],
        ['a/../../evil.txt', '".."'],
        ['a\\..\\..\\evil.txt', '".."'],
        ['/etc/passwd', 'absolute'],
        ['\\root.txt', 'absolute'],
        ['C:/Windows/evil.dll', 'drive letter'],
        ['c:evil.dll', 'drive letter'],
        ['a/b\0c', 'NUL'],
        ['a/CON', 'reserved'],
        ['a/nul.txt', 'reserved'],
        ['LPT1.pak', 'reserved'],
        ['a/file.txt:stream', 'invalid'],
        ['a/b?.txt', 'invalid'],
        ['trailing./x', 'dot or space'],
        ['trailing /x', 'dot or space'],
        ['', 'empty'],
        ['./', 'empty'],
    ])('rejects %s', (raw, reason) => {
        const result = checkEntryPath(raw, 'win32');
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.reason).toContain(reason);
    });

    it('only applies Windows name rules on Windows', () => {
        expect(checkEntryPath('a/CON', 'linux').ok).toBe(true);
        expect(checkEntryPath('../x', 'linux').ok).toBe(false);
    });
});

describe('normalizeEntries', () => {
    it('synthesises parent directories and sorts', () => {
        const entries = normalizeEntries([{ path: 'Mod\\Content\\Paks\\a.pak', isDirectory: false, sizeBytes: 5 }], 'win32');
        expect(entries).toEqual([
            { path: 'Mod/', isDirectory: true, sizeBytes: 0 },
            { path: 'Mod/Content/', isDirectory: true, sizeBytes: 0 },
            { path: 'Mod/Content/Paks/', isDirectory: true, sizeBytes: 0 },
            { path: 'Mod/Content/Paks/a.pak', isDirectory: false, sizeBytes: 5 },
        ]);
    });

    it('deduplicates directories', () => {
        const entries = normalizeEntries(
            [
                { path: 'A', isDirectory: true, sizeBytes: 0 },
                { path: 'A/', isDirectory: true, sizeBytes: 0 },
                { path: 'A/b.txt', isDirectory: false, sizeBytes: 1 },
            ],
            'win32',
        );
        expect(entries.map((e) => e.path)).toEqual(['A/', 'A/b.txt']);
    });

    it('throws ARCHIVE_UNSAFE for traversal and links', () => {
        expect(() => normalizeEntries([{ path: '../x', isDirectory: false, sizeBytes: 1 }], 'win32')).toThrow(
            expect.objectContaining({ code: 'ARCHIVE_UNSAFE' }),
        );
        expect(() => normalizeEntries([{ path: 'x', isDirectory: false, sizeBytes: 1, isLink: true }], 'win32')).toThrow(
            expect.objectContaining({ code: 'ARCHIVE_UNSAFE' }),
        );
    });

    it('rejects a file and folder with the same name', () => {
        expect(() =>
            normalizeEntries(
                [
                    { path: 'a', isDirectory: false, sizeBytes: 1 },
                    { path: 'a/b', isDirectory: false, sizeBytes: 1 },
                ],
                'win32',
            ),
        ).toThrow(expect.objectContaining({ code: 'ARCHIVE_INVALID' }));
    });
});

describe('normalizeEntries case folding', () => {
    const twoCases = [
        { path: 'a/X.pak', isDirectory: false, sizeBytes: 1 },
        { path: 'a/x.pak', isDirectory: false, sizeBytes: 2 },
    ];

    it('refuses files whose names differ only in case on Windows', () => {
        expect(() => normalizeEntries(twoCases, 'win32')).toThrow(expect.objectContaining({ code: 'ARCHIVE_INVALID' }));
        expect(() => normalizeEntries([{ path: 'a', isDirectory: false, sizeBytes: 1 }, { path: 'A/b', isDirectory: false, sizeBytes: 1 }], 'win32')).toThrow(
            expect.objectContaining({ code: 'ARCHIVE_INVALID' }),
        );
    });

    it('keeps them apart on case-sensitive platforms and still merges exact duplicates', () => {
        expect(normalizeEntries(twoCases, 'linux').filter((e) => !e.isDirectory)).toHaveLength(2);
        expect(normalizeEntries([twoCases[0]!, twoCases[0]!], 'win32').filter((e) => !e.isDirectory)).toHaveLength(1);
    });
});

describe('parseSltListing', () => {
    it('parses zip and 7z listings', () => {
        const stdout = [
            'Path = Mod\\Content',
            'Folder = +',
            'Size = 0',
            'Attributes = D',
            '',
            'Path = Mod\\Content\\a.pak',
            'Folder = -',
            'Size = 17',
            'Attributes = ',
            '',
            'Path = lnk',
            'Size = 12',
            'Attributes =  lrwxrwxrwx',
            '',
        ].join('\r\n');
        expect(parseSltListing(stdout)).toEqual([
            { path: 'Mod\\Content', isDirectory: true, isLink: false, sizeBytes: 0 },
            { path: 'Mod\\Content\\a.pak', isDirectory: false, isLink: false, sizeBytes: 17 },
            { path: 'lnk', isDirectory: false, isLink: true, sizeBytes: 12 },
        ]);
    });

    it('flags Windows reparse points (symlinks and junctions) as links', () => {
        const stdout = ['Path = junction', 'Folder = +', 'Size = 0', 'Attributes = DL', '', 'Path = file.lnk', 'Size = 3', 'Attributes = AL', ''].join('\r\n');
        expect(parseSltListing(stdout).map((e) => e.isLink)).toEqual([true, true]);
    });
});
