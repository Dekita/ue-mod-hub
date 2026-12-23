/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/logs/logs.test.ts
* 
* Tests for log tail reading and log file watching.
* 
*/
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTempDir } from '../testing/fake-core';
import { readTail } from './tail';
import { LogSubscriptions, LogWatchers } from './watchers';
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

describe('LogSubscriptions', () => {
    function setup() {
        const active = new Map<string, () => void>();
        const watcher: FileWatcher = {
            watch: (path, listener) => void active.set(path, listener),
            unwatch: (path) => void active.delete(path),
        };
        return { subscriptions: new LogSubscriptions(new LogWatchers(watcher)), active };
    }

    it('stops the poller after two watches without a game id and two unwatches', () => {
        const { subscriptions, active } = setup();
        // no game id sent: both resolved to the active game
        subscriptions.watch(1, 'ue4ss', undefined, 'ue4ss:palworld', '/UE4SS.log', () => undefined);
        subscriptions.watch(1, 'ue4ss', undefined, 'ue4ss:palworld', '/UE4SS.log', () => undefined);
        subscriptions.unwatch(1, 'ue4ss', undefined);
        expect(active.size).toBe(1);
        subscriptions.unwatch(1, 'ue4ss', undefined);
        expect(active.size).toBe(0);
    });

    it('follows the active game, and releases a watch whose game can no longer be resolved', () => {
        const { subscriptions, active } = setup();
        subscriptions.watch(1, 'ue4ss', undefined, 'ue4ss:a', '/a.log', () => undefined);
        subscriptions.watch(1, 'ue4ss', undefined, 'ue4ss:b', '/b.log', () => undefined);
        expect([...active.keys()]).toEqual(['/b.log']);
        subscriptions.unwatch(1, 'ue4ss', undefined);
        expect(active.size).toBe(0);

        subscriptions.watch(2, 'dna', 'g', 'dna:g', '/dna.log', () => undefined);
        subscriptions.unwatch(2, 'dna', 'g');
        expect(active.size).toBe(0);
    });

    it("drops a closed window's watches and records", () => {
        const { subscriptions, active } = setup();
        subscriptions.watch(7, 'ue4ss', undefined, 'ue4ss:a', '/a.log', () => undefined);
        subscriptions.watch(8, 'ue4ss', undefined, 'ue4ss:a', '/a.log', () => undefined);
        subscriptions.releaseSender(7);
        expect(active.size).toBe(1);
        subscriptions.unwatch(8, 'ue4ss', undefined);
        expect(active.size).toBe(0);
    });
});
