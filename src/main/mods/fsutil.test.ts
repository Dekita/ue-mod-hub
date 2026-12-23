import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import type * as FsPromises from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeTempDir } from '../testing/fake-core';
import { assertRealInside, matchExistingCase, mkdirInside, moveFile, resolveInside } from './fsutil';

/**
 * Makes renames out of a folder named `other-drive` fail the way a rename to another volume does, and
 * a copy stop half-way: 'fail' with an I/O error, 'hang' by never returning (the app was killed).
 */
const drives = vi.hoisted(() => ({ cutCopy: null as null | 'fail' | 'hang', onHang: null as null | (() => void) }));
vi.mock('node:fs/promises', async (importOriginal) => {
    const real = await importOriginal<typeof FsPromises>();
    const rename: typeof real.rename = async (from, to) => {
        if (String(from).includes('other-drive')) throw Object.assign(new Error('EXDEV: cross-device link not permitted'), { code: 'EXDEV' });
        return real.rename(from, to);
    };
    const copyFile: typeof real.copyFile = async (from, to, mode) => {
        if (drives.cutCopy === null) return real.copyFile(from, to, mode);
        const whole = await real.readFile(from);
        await real.writeFile(to, whole.subarray(0, Math.floor(whole.length / 2)));
        if (drives.cutCopy === 'fail') throw Object.assign(new Error('simulated I/O error'), { code: 'EIO' });
        drives.onHang?.();
        return new Promise<void>(() => undefined);
    };
    return { ...real, rename, copyFile, default: { ...real, rename, copyFile } };
});

let temp: { dir: string; cleanup: () => void };
beforeEach(() => {
    temp = makeTempDir('fsutil');
});
afterEach(() => {
    drives.cutCopy = null;
    drives.onHang = null;
    temp.cleanup();
});

describe('moveFile across drives', () => {
    const CONTENT = 'the whole file, every byte of it';
    let from: string;
    let to: string;
    beforeEach(() => {
        mkdirSync(join(temp.dir, 'other-drive'));
        mkdirSync(join(temp.dir, 'game'));
        from = join(temp.dir, 'other-drive', 'a.pak');
        to = join(temp.dir, 'game', 'a.pak');
        writeFileSync(from, CONTENT);
    });

    it('copies the file and removes the one it came from', async () => {
        await moveFile(from, to);
        expect(readFileSync(to, 'utf8')).toBe(CONTENT);
        expect(existsSync(from)).toBe(false);
        expect(readdirSync(join(temp.dir, 'game'))).toEqual(['a.pak']);
    });

    it('never has half a file under the name of the destination when it is killed while copying', async () => {
        drives.cutCopy = 'hang';
        const hung = new Promise<void>((resolve) => {
            drives.onHang = resolve;
        });
        void moveFile(from, to);
        await hung;
        expect(existsSync(to)).toBe(false);
        // What was written so far is under the name recovery removes (see undoPlacing), and the source is whole.
        expect(readdirSync(join(temp.dir, 'game'))).toEqual(['a.pak.uemodhub-part']);
        expect(readFileSync(from, 'utf8')).toBe(CONTENT);
    });

    it('leaves nothing at the destination when the copy fails', async () => {
        drives.cutCopy = 'fail';
        await expect(moveFile(from, to)).rejects.toMatchObject({ code: 'EIO' });
        expect(readdirSync(join(temp.dir, 'game'))).toEqual([]);
        expect(readFileSync(from, 'utf8')).toBe(CONTENT);
    });
});

describe('matchExistingCase', () => {
    it('follows the spelling of folders already in the game on Linux', async () => {
        mkdirSync(join(temp.dir, 'Pal', 'Content', 'Paks', '~mods'), { recursive: true });
        expect(await matchExistingCase(temp.dir, 'pal/Content/Paks/~Mods/New/a.pak', 'linux')).toBe('Pal/Content/Paks/~mods/New/a.pak');
        expect(await matchExistingCase(temp.dir, 'Pal/Content/Paks/LogicMods/b.pak', 'linux')).toBe('Pal/Content/Paks/LogicMods/b.pak');
    });

    it('leaves paths alone on Windows, where case does not matter', async () => {
        mkdirSync(join(temp.dir, 'Pal'));
        expect(await matchExistingCase(temp.dir, 'pal/x.pak', 'win32')).toBe('pal/x.pak');
    });
});

describe('mkdirInside', () => {
    it('creates missing folders inside the game folder and says which', async () => {
        const root = join(temp.dir, 'game');
        mkdirSync(join(root, 'Pal'), { recursive: true });
        const created = await mkdirInside(root, join(root, 'Pal', 'Content', 'Paks'));
        expect(created).toEqual([join(root, 'Pal', 'Content'), join(root, 'Pal', 'Content', 'Paks')]);
        expect(await mkdirInside(root, join(root, 'Pal', 'Content', 'Paks'))).toEqual([]);
    });

    it('checks for a link out of the game folder before creating anything behind it', async () => {
        const root = join(temp.dir, 'game');
        const outside = join(temp.dir, 'outside');
        mkdirSync(root, { recursive: true });
        mkdirSync(outside);
        // A junction needs no special rights on Windows; elsewhere this is a plain directory link.
        symlinkSync(outside, join(root, 'Linked'), 'junction');
        await expect(mkdirInside(root, join(root, 'Linked', 'New', 'Deeper'))).rejects.toMatchObject({ code: 'FORBIDDEN' });
        // mkdirTracked followed by the check used to leave these behind, outside the game folder
        expect(readdirSync(outside)).toEqual([]);
    });
});

/** Makes a directory link (a junction on Windows, which needs no special rights); false when the OS refuses. */
function linkDir(target: string, path: string): boolean {
    try {
        symlinkSync(target, path, 'junction');
        return true;
    } catch {
        return false;
    }
}

describe('assertRealInside', () => {
    it('accepts the game folder itself and real folders inside it', async () => {
        const root = join(temp.dir, 'game');
        mkdirSync(join(root, 'Pal', 'Content'), { recursive: true });
        await expect(assertRealInside(root, root)).resolves.toBeUndefined();
        await expect(assertRealInside(root, join(root, 'Pal', 'Content'))).resolves.toBeUndefined();
        // spelled with `..` but still inside
        await expect(assertRealInside(root, join(root, 'Pal', 'Content', '..'))).resolves.toBeUndefined();
    });

    it('refuses a junction or symlink in the game folder that leads outside it', async (ctx) => {
        const root = join(temp.dir, 'game');
        const outside = join(temp.dir, 'outside');
        mkdirSync(join(root, 'Pal'), { recursive: true });
        mkdirSync(join(outside, 'Deeper'), { recursive: true });
        if (!linkDir(outside, join(root, 'Pal', 'Linked'))) return ctx.skip();
        await expect(assertRealInside(root, join(root, 'Pal', 'Linked'))).rejects.toMatchObject({ code: 'FORBIDDEN' });
        // a real folder behind the link is outside too
        await expect(assertRealInside(root, join(root, 'Pal', 'Linked', 'Deeper'))).rejects.toMatchObject({ code: 'FORBIDDEN' });
        // the message names the folder inside the game, not where it leads
        await expect(assertRealInside(root, join(root, 'Pal', 'Linked'))).rejects.toThrow(/Pal[\\/]Linked/);
    });

    it('refuses a sibling folder whose name only starts like the game folder', async () => {
        const root = join(temp.dir, 'game');
        mkdirSync(root);
        mkdirSync(join(temp.dir, 'game-other'));
        await expect(assertRealInside(root, join(temp.dir, 'game-other'))).rejects.toMatchObject({ code: 'FORBIDDEN' });
        await expect(assertRealInside(root, temp.dir)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    });

    it('accepts a link that stays inside, and a game folder that is itself reached through a link', async (ctx) => {
        const real = join(temp.dir, 'library', 'game');
        mkdirSync(join(real, 'Pal', 'Content'), { recursive: true });
        if (!linkDir(join(real, 'Pal', 'Content'), join(real, 'Shortcut'))) return ctx.skip();
        await expect(assertRealInside(real, join(real, 'Shortcut'))).resolves.toBeUndefined();
        // e.g. a Steam library on a linked drive
        const viaLink = join(temp.dir, 'linked-game');
        if (!linkDir(real, viaLink)) return ctx.skip();
        await expect(assertRealInside(viaLink, join(viaLink, 'Pal', 'Content'))).resolves.toBeUndefined();
        await expect(assertRealInside(viaLink, join(real, 'Pal'))).resolves.toBeUndefined();
    });

    it('rejects a folder that does not exist rather than passing it', async () => {
        const root = join(temp.dir, 'game');
        mkdirSync(root);
        await expect(assertRealInside(root, join(root, 'Missing'))).rejects.toThrow();
    });
});

describe('resolveInside', () => {
    it('resolves forward-slash paths under the game folder', () => {
        const root = join(temp.dir, 'game');
        expect(resolveInside(root, 'Pal/Content/Paks/a.pak')).toBe(join(root, 'Pal', 'Content', 'Paks', 'a.pak'));
        expect(resolveInside(root, 'Pal/../Pal/a.pak')).toBe(join(root, 'Pal', 'a.pak'));
    });

    it('refuses paths that leave the game folder or name it', () => {
        const root = join(temp.dir, 'game');
        mkdirSync(root);
        writeFileSync(join(temp.dir, 'secret.txt'), 'x');
        for (const rel of [
            '../secret.txt',
            'Pal/../../secret.txt',
            '..',
            '.',
            '',
            'Pal/..',
            '/etc/passwd',
            '//server/share/file',
            'C:/Windows/win.ini',
            'C:\\Windows\\win.ini',
            'c:secret.txt',
            'Pal/a.pak\0.txt',
            '\0',
            '../game-other/a.pak',
        ]) {
            expect(() => resolveInside(root, rel), JSON.stringify(rel)).toThrow(expect.objectContaining({ code: 'FORBIDDEN' }));
        }
    });

    it.runIf(process.platform === 'win32')('refuses backslash traversal on Windows', () => {
        const root = join(temp.dir, 'game');
        for (const rel of ['..\\secret.txt', 'Pal\\..\\..\\secret.txt', '\\Windows\\win.ini', '\\\\server\\share\\file']) {
            expect(() => resolveInside(root, rel), rel).toThrow(expect.objectContaining({ code: 'FORBIDDEN' }));
        }
    });
});
