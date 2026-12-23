/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/base/mutex.test.ts
*
* Tests for the keyed mutex: one task at a time per key, and what it reports about held keys.
*
*/
import { describe, expect, it } from 'vitest';
import { KeyedMutex } from './mutex';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('KeyedMutex', () => {
    it('runs the tasks of one key in call order, also after one that failed', async () => {
        const mutex = new KeyedMutex();
        const order: string[] = [];
        const first = mutex.run('a', async () => {
            await tick();
            order.push('first');
            throw new Error('failed');
        });
        const second = mutex.run('a', async () => void order.push('second'));
        await expect(first).rejects.toThrow('failed');
        await second;
        expect(order).toEqual(['first', 'second']);
    });

    it('says which keys are held, and when none is any more', async () => {
        const mutex = new KeyedMutex();
        expect(mutex.held()).toEqual([]);
        await mutex.idle();
        let release!: () => void;
        const running = mutex.run('a', () => new Promise<void>((resolve) => (release = resolve)));
        const failing = mutex.run('b', async () => {
            throw new Error('failed');
        });
        failing.catch(() => undefined);
        expect(mutex.held().sort()).toEqual(['a', 'b']);
        let idle = false;
        const waiting = mutex.idle().then(() => {
            idle = true;
        });
        await tick();
        expect(mutex.held()).toEqual(['a']);
        // a task queued while waiting is waited for as well
        const queued = mutex.run('a', tick);
        release();
        await running;
        expect(idle).toBe(false);
        await queued;
        await waiting;
        expect(mutex.held()).toEqual([]);
    });
});
