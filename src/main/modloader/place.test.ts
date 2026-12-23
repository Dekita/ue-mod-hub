/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/modloader/place.test.ts
* 
* Tests for the loader file placement: exact rollback, stale-file removal and hash-checked removal.
* 
*/
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import * as fsp from 'node:fs/promises';
import type * as FsPromises from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hashFile } from '../base/fs';
import { Placement, removeFiles } from './place';

vi.mock('node:fs/promises', async (importOriginal) => {
    const actual = await importOriginal<typeof FsPromises>();
    return { ...actual, copyFile: vi.fn(actual.copyFile) };
});

let dir: string;
let root: string;
const at = (rel: string) => join(root, ...rel.split('/'));
const put = (rel: string, text: string) => {
    mkdirSync(dirname(at(rel)), { recursive: true });
    writeFileSync(at(rel), text);
};

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'place-'));
    root = join(dir, 'game');
    mkdirSync(root);
    writeFileSync(join(dir, 'new.dll'), 'NEW');
});
afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
});

describe('Placement', () => {
    it('puts the original back when the copy over it fails halfway', async () => {
        put('Bin/dwmapi.dll', 'ORIGINAL');
        const placement = new Placement(root, join(dir, 'scratch'));
        const real = (await vi.importActual<typeof FsPromises>('node:fs/promises')).copyFile;
        // The backup copy succeeds; the copy of the new file truncates the target, then fails.
        vi.mocked(fsp.copyFile)
            .mockImplementationOnce(real)
            .mockImplementationOnce(async (_src, dest) => {
                writeFileSync(dest as string, 'PARTIAL');
                throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
            });
        await expect(placement.placeFile(join(dir, 'new.dll'), at('Bin/dwmapi.dll'))).rejects.toThrow('disk full');
        await placement.rollback();
        expect(readFileSync(at('Bin/dwmapi.dll'), 'utf8')).toBe('ORIGINAL');
    });

    it('moves stale files aside and puts them back on rollback', async () => {
        put('Bin/old.dll', 'OLD');
        const placement = new Placement(root, join(dir, 'scratch'));
        await placement.placeFile(join(dir, 'new.dll'), at('Bin/new.dll'));
        const { failed, kept } = await placement.removeStale(['Bin/old.dll'], undefined);
        expect({ failed, kept }).toEqual({ failed: [], kept: [] });
        expect(existsSync(at('Bin/old.dll'))).toBe(false);
        await placement.rollback();
        expect(readFileSync(at('Bin/old.dll'), 'utf8')).toBe('OLD');
        expect(existsSync(at('Bin/new.dll'))).toBe(false);
    });

    it("moves a player's file to another folder without making it the loader's, and moves it back on rollback", async () => {
        put('Bin/Mods/MyMod/main.lua', 'MINE');
        put('Bin/ue4ss/Mods/Taken/main.lua', 'THERE');
        put('Bin/Mods/Taken/main.lua', 'OLD');
        const placement = new Placement(root, join(dir, 'scratch'));
        expect(await placement.moveFile(at('Bin/Mods/MyMod/main.lua'), at('Bin/ue4ss/Mods/MyMod/main.lua'))).toBe(true);
        // A file already at the new place is never replaced.
        expect(await placement.moveFile(at('Bin/Mods/Taken/main.lua'), at('Bin/ue4ss/Mods/Taken/main.lua'))).toBe(false);
        expect(readFileSync(at('Bin/ue4ss/Mods/Taken/main.lua'), 'utf8')).toBe('THERE');
        expect(readFileSync(at('Bin/ue4ss/Mods/MyMod/main.lua'), 'utf8')).toBe('MINE');
        expect(existsSync(at('Bin/Mods/MyMod/main.lua'))).toBe(false);
        // Not one of the install's files: an uninstall would not remove it.
        expect(placement.result().files).toEqual([]);
        expect(placement.emptiedDirs().map((d) => d.split('\\').join('/'))).toContain('Bin/Mods/MyMod');
        await expect(placement.moveFile(at('Bin/Mods/Taken/main.lua'), join(dir, 'outside.lua'))).rejects.toMatchObject({ code: 'ARCHIVE_UNSAFE' });

        await placement.rollback();
        expect(readFileSync(at('Bin/Mods/MyMod/main.lua'), 'utf8')).toBe('MINE');
        expect(existsSync(at('Bin/ue4ss/Mods/MyMod'))).toBe(false);
        expect(readFileSync(at('Bin/ue4ss/Mods/Taken/main.lua'), 'utf8')).toBe('THERE');
    });

    it('leaves a stale file alone when it changed since it was installed', async () => {
        put('Bin/old.dll', 'OLD');
        const sums = { 'Bin/old.dll': await hashFile(at('Bin/old.dll')) };
        put('Bin/old.dll', 'EDITED');
        const placement = new Placement(root, join(dir, 'scratch'));
        expect(await placement.removeStale(['Bin/old.dll'], sums)).toEqual({ failed: [], kept: ['Bin/old.dll'] });
        expect(readFileSync(at('Bin/old.dll'), 'utf8')).toBe('EDITED');
    });

    it('records the size and hash of placed files as they end up', async () => {
        const placement = new Placement(root, join(dir, 'scratch'));
        await placement.placeFile(join(dir, 'new.dll'), at('Bin/new.dll'));
        writeFileSync(at('Bin/new.dll'), 'NEW+settings');
        expect(await placement.sums()).toEqual({ 'Bin/new.dll': await hashFile(at('Bin/new.dll')) });
    });
});

describe('removeFiles', () => {
    it('removes unchanged files, keeps changed ones, and removes files without a recorded hash', async () => {
        put('a.dll', 'A');
        put('b.ini', 'B');
        put('c.txt', 'C');
        const sums = { 'a.dll': await hashFile(at('a.dll')), 'b.ini': await hashFile(at('b.ini')) };
        put('b.ini', 'b'); // same size, different contents
        const result = await removeFiles(root, ['a.dll', 'b.ini', 'c.txt', 'missing.dll'], sums);
        expect(result).toEqual({ removed: 2, failed: [], kept: ['b.ini'] });
        expect(existsSync(at('a.dll'))).toBe(false);
        expect(existsSync(at('c.txt'))).toBe(false);
        expect(readFileSync(at('b.ini'), 'utf8')).toBe('b');
    });
});
