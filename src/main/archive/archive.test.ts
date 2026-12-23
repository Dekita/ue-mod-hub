/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/archive/archive.test.ts
* 
* Tests for the archive service listing and extracting archives into a temp folder.
* 
*/
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { nullLogger } from '../base/logger';
import { createArchiveService } from './index';
import { list7z, sevenZipBinary } from './sevenzip';
import { buildZip } from './testing/zip-writer';

const archives = createArchiveService({ logger: nullLogger });
let dir: string;

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'uemh-archive-'));
});
afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
});

function writeZip(name: string, entries: Parameters<typeof buildZip>[0]): string {
    const file = join(dir, name);
    writeFileSync(file, buildZip(entries));
    return file;
}

describe('archive service', () => {
    it('reports supported extensions', () => {
        expect(archives.isSupported('a.ZIP')).toBe(true);
        expect(archives.isSupported('a.7z')).toBe(true);
        expect(archives.isSupported('a.rar')).toBe(true);
        expect(archives.isSupported('a.tar.gz')).toBe(false);
        expect(archives.isSupported('a.exe')).toBe(false);
    });

    it('lists a zip with normalised paths and synthesised folders', async () => {
        const zip = writeZip('good.zip', [
            { name: 'Mod/Content/Paks/a.pak', data: 'pakdata' },
            { name: 'Mod/readme.txt', data: 'hi' },
        ]);
        const entries = await archives.list(zip);
        expect(entries).toEqual([
            { path: 'Mod/', isDirectory: true, sizeBytes: 0 },
            { path: 'Mod/Content/', isDirectory: true, sizeBytes: 0 },
            { path: 'Mod/Content/Paks/', isDirectory: true, sizeBytes: 0 },
            { path: 'Mod/Content/Paks/a.pak', isDirectory: false, sizeBytes: 7 },
            { path: 'Mod/readme.txt', isDirectory: false, sizeBytes: 2 },
        ]);
    });

    it('extracts a zip once and reports progress', async () => {
        const zip = writeZip('good.zip', [
            { name: 'Mod/Content/Paks/a.pak', data: 'pakdata' },
            { name: 'Mod/readme.txt', data: 'hi' },
        ]);
        const dest = join(dir, 'out');
        const progress: number[] = [];
        await archives.extract(zip, dest, { onProgress: (f) => progress.push(f) });
        expect(readFileSync(join(dest, 'Mod/Content/Paks/a.pak'), 'utf8')).toBe('pakdata');
        expect(readFileSync(join(dest, 'Mod/readme.txt'), 'utf8')).toBe('hi');
        expect(progress.at(-1)).toBe(1);
    });

    it('refuses an archive that would unpack to more than the cap, before writing anything', async () => {
        const zip = writeZip('big.zip', [
            { name: 'a.pak', data: 'x'.repeat(600) },
            { name: 'b.pak', data: 'x'.repeat(600) },
        ]);
        const dest = join(dir, 'out');
        const capped = createArchiveService({ logger: nullLogger }, { maxExtractedBytes: 1000 });
        await expect(capped.extract(zip, dest)).rejects.toMatchObject({ code: 'ARCHIVE_UNSAFE', message: expect.stringContaining('more than the') });
        expect(existsSync(dest)).toBe(false);
        // only the files that would be unpacked count
        await capped.extract(writeZip('mixed.zip', [{ name: 'a.pak', data: 'x'.repeat(600) }, { name: 'readme.txt', data: 'x'.repeat(600) }]), dest, { extensions: ['pak'] });
        expect(readdirSync(dest)).toEqual(['a.pak']);
    });

    it('refuses to unpack when the drive has too little free space, with a clear error', async () => {
        const zip = writeZip('good.zip', [{ name: 'a.pak', data: 'x'.repeat(600) }]);
        const dest = join(dir, 'out');
        const asked: string[] = [];
        const full = createArchiveService({ logger: nullLogger }, { freeBytes: async (where) => (asked.push(where), 500) });
        await expect(full.extract(zip, dest)).rejects.toMatchObject({ code: 'IO', message: expect.stringMatching(/Not enough free space.*needs 600 bytes.*500 bytes is free/) });
        expect(asked).toEqual([dest]);
        expect(existsSync(dest)).toBe(false);
        // unknown free space does not block
        await createArchiveService({ logger: nullLogger }, { freeBytes: async () => null }).extract(zip, dest);
        expect(readdirSync(dest)).toEqual(['a.pak']);
    });

    it('stops reading a listing that is longer than the bound', async () => {
        const zip = writeZip('many.zip', Array.from({ length: 50 }, (_, i) => ({ name: `file-${i}.pak`, data: 'x' })));
        await expect(list7z(zip, 'zip', undefined, 200)).rejects.toMatchObject({ code: 'ARCHIVE_INVALID', message: 'The archive lists too many files to open' });
        expect(await list7z(zip, 'zip')).toHaveLength(50);
    });

    it('extracts only the requested file types', async () => {
        const zip = writeZip('mixed.zip', [
            { name: 'Mod/Content/Paks/a.PAK', data: 'pak' },
            { name: 'Mod/b.utoc', data: 'utoc' },
            { name: 'Mod/big.bin', data: 'x'.repeat(1000) },
            { name: 'Mod/readme.txt', data: 'hi' },
        ]);
        const dest = join(dir, 'only');
        await archives.extract(zip, dest, { extensions: ['pak', 'utoc'] });
        expect(existsSync(join(dest, 'Mod/Content/Paks/a.PAK'))).toBe(true);
        expect(existsSync(join(dest, 'Mod/b.utoc'))).toBe(true);
        expect(existsSync(join(dest, 'Mod/big.bin'))).toBe(false);
        expect(existsSync(join(dest, 'Mod/readme.txt'))).toBe(false);
    });

    it('rejects ../ entries and writes nothing outside the staging dir', async () => {
        const zip = writeZip('evil.zip', [
            { name: 'ok.txt', data: 'ok' },
            { name: '../evil.txt', data: 'bad' },
            { name: 'a/../../evil2.txt', data: 'bad' },
        ]);
        await expect(archives.list(zip)).rejects.toMatchObject({ code: 'ARCHIVE_UNSAFE' });
        const staging = join(dir, 'stage', 'inner');
        mkdirSync(join(dir, 'stage'));
        await expect(archives.extract(zip, staging)).rejects.toMatchObject({ code: 'ARCHIVE_UNSAFE' });
        expect(existsSync(join(dir, 'evil.txt'))).toBe(false);
        expect(existsSync(join(dir, 'stage', 'evil.txt'))).toBe(false);
        expect(existsSync(join(dir, 'evil2.txt'))).toBe(false);
        expect(existsSync(staging)).toBe(false);
        expect(readdirSync(join(dir, 'stage'))).toEqual([]);
    });

    it.each([
        ['absolute', '/root.txt'],
        ['drive letter', 'C:/evil.txt'],
        ['backslash traversal', '..\\evil.txt'],
        ['device name', 'Mods/CON'],
    ])('rejects %s entries', async (_label, name) => {
        const zip = writeZip('bad.zip', [{ name, data: 'x' }]);
        await expect(archives.list(zip)).rejects.toMatchObject({ code: 'ARCHIVE_UNSAFE' });
        await expect(archives.extract(zip, join(dir, 'out'))).rejects.toMatchObject({ code: 'ARCHIVE_UNSAFE' });
        expect(existsSync(join(dir, 'out'))).toBe(false);
    });

    it('rejects symlink entries', async () => {
        const zip = writeZip('link.zip', [
            { name: 'lnk', data: '../../target', unixMode: 0o120777 },
            { name: 'f.txt', data: 'x', unixMode: 0o100644 },
        ]);
        await expect(archives.list(zip)).rejects.toMatchObject({ code: 'ARCHIVE_UNSAFE' });
        await expect(archives.extract(zip, join(dir, 'out'))).rejects.toMatchObject({ code: 'ARCHIVE_UNSAFE' });
    });

    it('reports corrupt archives as ARCHIVE_INVALID', async () => {
        for (const name of ['bad.zip', 'bad.7z', 'bad.rar']) {
            const file = join(dir, name);
            writeFileSync(file, 'this is not an archive');
            await expect(archives.list(file)).rejects.toMatchObject({ code: 'ARCHIVE_INVALID' });
            await expect(archives.extract(file, join(dir, `out-${name}`))).rejects.toMatchObject({ code: 'ARCHIVE_INVALID' });
        }
    });

    it('refuses unsupported types and missing files', async () => {
        writeFileSync(join(dir, 'x.exe'), 'MZ');
        await expect(archives.list(join(dir, 'x.exe'))).rejects.toMatchObject({ code: 'ARCHIVE_INVALID' });
        await expect(archives.list(join(dir, 'missing.zip'))).rejects.toMatchObject({ code: 'ARCHIVE_MISSING' });
    });

    it('honours an aborted signal', async () => {
        const zip = writeZip('good.zip', [{ name: 'a.pak', data: 'x' }]);
        const controller = new AbortController();
        controller.abort();
        await expect(archives.extract(zip, join(dir, 'out'), { signal: controller.signal })).rejects.toMatchObject({ code: 'CANCELLED' });
    });

    it('lists and extracts a 7z packed by 7za', async () => {
        const tree = join(dir, 'tree');
        mkdirSync(join(tree, 'MyMod', 'Scripts'), { recursive: true });
        writeFileSync(join(tree, 'MyMod', 'Scripts', 'main.lua'), 'print(1)');
        writeFileSync(join(tree, 'MyMod', 'enabled.txt'), '');
        const archive = join(dir, 'mod.7z');
        execFileSync(sevenZipBinary(), ['a', '-t7z', '-bso0', archive, join(tree, 'MyMod')], { windowsHide: true });
        const entries = await archives.list(archive);
        expect(entries.map((e) => e.path)).toEqual(['MyMod/', 'MyMod/Scripts/', 'MyMod/Scripts/main.lua', 'MyMod/enabled.txt']);
        const dest = join(dir, 'out7z');
        await archives.extract(archive, dest);
        expect(readFileSync(join(dest, 'MyMod', 'Scripts', 'main.lua'), 'utf8')).toBe('print(1)');
    });
});
