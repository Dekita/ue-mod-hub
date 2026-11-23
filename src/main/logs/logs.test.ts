import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTempDir } from '../games/testing/fake-core';
import { readTail } from './tail';
import { LogWatchers } from './watchers';
import type { FileWatcher } from './watchers';

let temp: { dir: string; cleanup: () => void };
beforeEach(() => {
    temp = makeTempDir('logs');
});
afterEach(() => temp.cleanup());

describe('readTail', () => {
    it('returns the whole small file', async () => {
        const file = join(temp.dir, 'a.log');
        writeFileSync(file, '\uFEFFline 1\nline 2\n');
        expect(await readTail(file)).toEqual({ exists: true, text: 'line 1\nline 2\n', truncated: false });
    });

    it('returns the tail of a big file without a partial first line', async () => {
        const file = join(temp.dir, 'big.log');
        const lines = Array.from({ length: 1000 }, (_, i) => `line ${i}`);
        writeFileSync(file, `${lines.join('\n')}\n`);
        const tail = await readTail(file, 100);
        expect(tail.truncated).toBe(true);
        expect(tail.text.endsWith('line 999\n')).toBe(true);
        expect(tail.text.startsWith('line ')).toBe(true);
        expect(tail.text.length).toBeLessThanOrEqual(100);
    });

    it('reports a missing file', async () => {
        expect(await readTail(join(temp.dir, 'nope.log'))).toEqual({ exists: false, text: '', truncated: false });
    });
});

describe('LogWatchers', () => {
    function fakeWatcher() {
        const active = new Map<string, () => void>();
        const watcher: FileWatcher = {
            watch: (path, listener) => void active.set(path, listener),
            unwatch: (path) => void active.delete(path),
        };
        return { watcher, active };
    }

    it('ref-counts per key and sender', () => {
        const { watcher, active } = fakeWatcher();
        const watchers = new LogWatchers(watcher);
        let changes = 0;
        watchers.watch('app:', '/log', 1, () => changes++);
        watchers.watch('app:', '/log', 1, () => changes++);
        watchers.watch('app:', '/log', 2, () => changes++);
        expect(active.size).toBe(1);
        active.get('/log')?.();
        expect(changes).toBe(1);

        watchers.unwatch('app:', 1);
        watchers.unwatch('app:', 2);
        expect(active.size).toBe(1);
        watchers.unwatch('app:', 1);
        expect(active.size).toBe(0);
        watchers.unwatch('app:', 1);
    });

    it('releases everything a closed window held', () => {
        const { watcher, active } = fakeWatcher();
        const watchers = new LogWatchers(watcher);
        watchers.watch('app:', '/app.log', 7, () => undefined);
        watchers.watch('ue4ss:g', '/ue4ss.log', 7, () => undefined);
        watchers.watch('ue4ss:g', '/ue4ss.log', 8, () => undefined);
        watchers.releaseSender(7);
        expect(watchers.activeKeys()).toEqual(['ue4ss:g']);
        expect([...active.keys()]).toEqual(['/ue4ss.log']);
    });
});
