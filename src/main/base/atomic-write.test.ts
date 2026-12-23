/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/base/atomic-write.test.ts
*
* Tests for the atomic writer: the target is the old file or the new one, never a part of either,
* no temp file is left behind, and a briefly locked target is waited for.
*
*/
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import type * as Fs from 'node:fs';
import type * as FsPromises from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isRetryableFsError, jsonText, writeFileAtomic, writeFileAtomicSync, writeJsonAtomic, writeJsonAtomicSync } from './atomic-write';

/** Rename failures to inject: each entry fails one rename with that code. */
const failures: string[] = [];
const renames = { async: 0, sync: 0 };
/** What the target held each time a rename was about to run. */
const targetBeforeRename: (string | null)[] = [];

const fail = (code: string): never => {
    throw Object.assign(new Error(`${code}: injected`), { code });
};
const peek = (path: string): string | null => {
    try {
        return readFileSync(path, 'utf8');
    } catch {
        return null;
    }
};

vi.mock('node:fs/promises', async (importOriginal) => {
    const real = await importOriginal<typeof FsPromises>();
    return {
        ...real,
        rename: async (from: string, to: string) => {
            renames.async++;
            targetBeforeRename.push(peek(to));
            const code = failures.shift();
            if (code) fail(code);
            return real.rename(from, to);
        },
    };
});

vi.mock('node:fs', async (importOriginal) => {
    const real = await importOriginal<typeof Fs>();
    return {
        ...real,
        renameSync: (from: string, to: string) => {
            renames.sync++;
            targetBeforeRename.push(peek(to));
            const code = failures.shift();
            if (code) fail(code);
            real.renameSync(from, to);
        },
    };
});

let root: string;
const temps = (dir = root): string[] => readdirSync(dir).filter((name) => name.endsWith('.tmp'));

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'umh-atomic-'));
    failures.length = 0;
    targetBeforeRename.length = 0;
    renames.async = 0;
    renames.sync = 0;
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('writeFileAtomic', () => {
    it('writes text and bytes, creating missing folders', async () => {
        const text = join(root, 'a', 'b', 'data.txt');
        await writeFileAtomic(text, 'héllo');
        expect(readFileSync(text, 'utf8')).toBe('héllo');
        const bytes = join(root, 'a', 'bytes.bin');
        await writeFileAtomic(bytes, new Uint8Array([0, 1, 2, 255]));
        expect([...readFileSync(bytes)]).toEqual([0, 1, 2, 255]);
        expect(temps(join(root, 'a'))).toEqual([]);
        expect(temps(join(root, 'a', 'b'))).toEqual([]);
    });

    it('keeps the old content in place until the complete new file is renamed over it', async () => {
        const target = join(root, 'data.json');
        writeFileSync(target, 'old');
        await writeFileAtomic(target, 'x'.repeat(200_000));
        expect(targetBeforeRename).toEqual(['old']);
        expect(readFileSync(target, 'utf8')).toHaveLength(200_000);
        expect(temps()).toEqual([]);
    });

    it('waits out a briefly locked target', async () => {
        const target = join(root, 'data.json');
        writeFileSync(target, 'old');
        failures.push('EPERM', 'EBUSY', 'EACCES');
        await writeFileAtomic(target, 'new');
        expect(renames.async).toBe(4);
        expect(readFileSync(target, 'utf8')).toBe('new');
        expect(temps()).toEqual([]);
    });

    it('gives up on a target that stays locked, leaving the old file and no temp file', async () => {
        const target = join(root, 'data.json');
        writeFileSync(target, 'old');
        failures.push(...Array<string>(10).fill('EBUSY'));
        await expect(writeFileAtomic(target, 'new')).rejects.toMatchObject({ code: 'EBUSY' });
        expect(renames.async).toBe(6);
        expect(readFileSync(target, 'utf8')).toBe('old');
        expect(temps()).toEqual([]);
    });

    it('does not retry other errors', async () => {
        const target = join(root, 'data.json');
        writeFileSync(target, 'old');
        failures.push('ENOSPC');
        await expect(writeFileAtomic(target, 'new')).rejects.toMatchObject({ code: 'ENOSPC' });
        expect(renames.async).toBe(1);
        expect(readFileSync(target, 'utf8')).toBe('old');
        expect(temps()).toEqual([]);
    });

    it('leaves a folder in the target place untouched', async () => {
        const target = join(root, 'blocked');
        mkdirSync(target);
        writeFileSync(join(target, 'keep.txt'), 'x');
        await expect(writeFileAtomic(target, 'new')).rejects.toThrow();
        expect(readFileSync(join(target, 'keep.txt'), 'utf8')).toBe('x');
        expect(temps()).toEqual([]);
    });

    it('fails without leaving anything when the folder cannot be made', async () => {
        writeFileSync(join(root, 'file'), 'x');
        await expect(writeFileAtomic(join(root, 'file', 'under', 'data.json'), 'new')).rejects.toThrow();
        expect(readdirSync(root)).toEqual(['file']);
    });

    it('lets writes to one target run side by side: one of them wins whole', async () => {
        const target = join(root, 'data.json');
        const contents = Array.from({ length: 8 }, (_, i) => String(i).repeat(50_000));
        // On Windows renames onto one target can lock each other out past the retries (a loaded
        // machine): such a write fails cleanly, and the file is still one whole content.
        const results = await Promise.allSettled(contents.map((content) => writeFileAtomic(target, content)));
        expect(results.some((r) => r.status === 'fulfilled')).toBe(true);
        for (const r of results) if (r.status === 'rejected') expect(isRetryableFsError(r.reason)).toBe(true);
        expect(contents).toContain(readFileSync(target, 'utf8'));
        expect(temps()).toEqual([]);
    });

    it.skipIf(process.platform === 'win32')('creates a new file with the mode asked for', async () => {
        const target = join(root, 'secret');
        await writeFileAtomic(target, 'k', { mode: 0o600 });
        expect(statSync(target).mode & 0o777).toBe(0o600);
    });
});

describe('writeFileAtomicSync', () => {
    it('fails fast on a locked target unless retries are asked for', () => {
        const target = join(root, 'data.json');
        writeFileSync(target, 'old');
        failures.push('EPERM');
        expect(() => writeFileAtomicSync(target, 'new')).toThrow(/EPERM/);
        expect(renames.sync).toBe(1);
        expect(readFileSync(target, 'utf8')).toBe('old');
        expect(temps()).toEqual([]);
    });

    it('retries at quit and then writes', () => {
        const target = join(root, 'data.json');
        writeFileSync(target, 'old');
        failures.push('EPERM', 'EBUSY');
        writeFileAtomicSync(target, 'new', { retries: 5 });
        expect(renames.sync).toBe(3);
        expect(targetBeforeRename).toEqual(['old', 'old', 'old']);
        expect(readFileSync(target, 'utf8')).toBe('new');
        expect(temps()).toEqual([]);
    });

    it('stops after the retries it was given, and never retries other errors', () => {
        const target = join(root, 'data.json');
        writeFileSync(target, 'old');
        failures.push('EBUSY', 'EBUSY', 'EBUSY');
        expect(() => writeFileAtomicSync(target, 'new', { retries: 2 })).toThrow(/EBUSY/);
        expect(renames.sync).toBe(3);
        failures.length = 0;
        failures.push('EIO');
        expect(() => writeFileAtomicSync(target, 'new', { retries: 5 })).toThrow(/EIO/);
        expect(renames.sync).toBe(4);
        expect(readFileSync(target, 'utf8')).toBe('old');
        expect(temps()).toEqual([]);
    });

    it('writes bytes and creates missing folders', () => {
        const target = join(root, 'deep', 'er', 'bytes.bin');
        writeFileAtomicSync(target, new Uint8Array([9, 8, 7]));
        expect([...readFileSync(target)]).toEqual([9, 8, 7]);
    });
});

describe('JSON helpers', () => {
    it('write indented JSON ending in a newline', async () => {
        expect(jsonText({ a: 1 }, 2)).toBe('{\n  "a": 1\n}\n');
        const a = join(root, 'a.json');
        const b = join(root, 'b.json');
        await writeJsonAtomic(a, { a: [1] });
        writeJsonAtomicSync(b, { a: [1] }, { indent: 4 });
        expect(readFileSync(a, 'utf8')).toBe('{\n  "a": [\n    1\n  ]\n}\n');
        expect(readFileSync(b, 'utf8')).toBe('{\n    "a": [\n        1\n    ]\n}\n');
    });

    it('leaves the old file when the value cannot be turned into JSON', () => {
        const target = join(root, 'a.json');
        writeFileSync(target, 'old');
        const loop: Record<string, unknown> = {};
        loop['self'] = loop;
        expect(() => writeJsonAtomicSync(target, loop)).toThrow();
        expect(readFileSync(target, 'utf8')).toBe('old');
        expect(temps()).toEqual([]);
    });
});

describe('isRetryableFsError', () => {
    it('knows the codes Windows gives for a file held open', () => {
        for (const code of ['EPERM', 'EBUSY', 'EACCES']) expect(isRetryableFsError(Object.assign(new Error(code), { code }))).toBe(true);
        for (const value of [Object.assign(new Error('x'), { code: 'ENOENT' }), new Error('x'), null, undefined, 'EPERM']) {
            expect(isRetryableFsError(value)).toBe(false);
        }
    });
});
