/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/shell/quit.test.ts
*
* Tests for the quit guard: asking before quitting with jobs running.
*
*/
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@shared/errors';
import type { Job } from '@shared/types';
import { createJobsService } from '../base/jobs';
import { nullLogger } from '../base/logger';
import { KeyedMutex } from '../base/mutex';
import { QUIT_EXPECTED_MS, createQuitGuard, quitMessage } from './quit';

const job = (title: string, state: Job['state'] = 'running') => ({ id: title, title, state }) as Job;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(running: Job[], answer: 'wait' | 'quit') {
    const state = { jobs: running };
    const confirm = vi.fn(async () => answer);
    const quit = vi.fn();
    const save = vi.fn();
    const shutdown = vi.fn(async () => {
        state.jobs = [];
        return 0;
    });
    const resume = vi.fn();
    const guard = createQuitGuard({ jobs: { list: () => state.jobs, shutdown, resume }, confirm, quit, save, logger: nullLogger, graceMs: 10, unwindMs: 20 });
    return { guard, confirm, quit, save, shutdown, resume, state };
}

describe('createQuitGuard', () => {
    it('lets the app quit at once when nothing is running', () => {
        const { guard, confirm } = setup([job('old', 'done')], 'quit');
        expect(guard.request()).toBe(true);
        expect(confirm).not.toHaveBeenCalled();
    });

    it('holds the quit and asks; "wait" leaves the jobs alone and asks again next time', async () => {
        const { guard, confirm, quit, shutdown } = setup([job('Install A')], 'wait');
        expect(guard.request()).toBe(false);
        // a second close while the question is open does not ask twice
        expect(guard.request()).toBe(false);
        await flush();
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(confirm).toHaveBeenCalledWith([expect.objectContaining({ title: 'Install A' })]);
        expect(shutdown).not.toHaveBeenCalled();
        expect(quit).not.toHaveBeenCalled();
        expect(guard.request()).toBe(false);
        await flush();
        expect(confirm).toHaveBeenCalledTimes(2);
    });

    it('"quit" aborts the jobs, waits for them, saves, then quits and lets that quit through', async () => {
        const order: string[] = [];
        const { guard, quit, save, shutdown } = setup([job('Install A')], 'quit');
        shutdown.mockImplementation(async () => {
            order.push('shutdown');
            return 1;
        });
        save.mockImplementation(() => order.push('save'));
        quit.mockImplementation(() => order.push('quit'));
        expect(guard.request()).toBe(false);
        await flush();
        // a job still going after the grace is putting files back: it gets the longer wait as well
        expect(shutdown.mock.calls).toEqual([[10], [20]]);
        expect(order).toEqual(['shutdown', 'shutdown', 'save', 'quit']);
        // the quit it started (and the window close that follows) is not held again, even with a job left
        expect(guard.request()).toBe(true);
    });
});

describe('QuitGuard.settle (the update installer)', () => {
    it('goes ahead at once, state saved, when nothing is running', async () => {
        const { guard, confirm, quit, save } = setup([job('old', 'done')], 'wait');
        expect(await guard.settle()).toBe(true);
        expect(confirm).not.toHaveBeenCalled();
        expect(save).toHaveBeenCalledTimes(1);
        // whoever asked ends the app; the guard does not quit on top of that
        expect(quit).not.toHaveBeenCalled();
    });

    it('asks while jobs run and holds the installer back on "wait"', async () => {
        const { guard, confirm, shutdown, save } = setup([job('Install A')], 'wait');
        expect(await guard.settle()).toBe(false);
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(shutdown).not.toHaveBeenCalled();
        expect(save).not.toHaveBeenCalled();
        // the app is still guarded
        expect(guard.request()).toBe(false);
    });

    it('on "quit" shuts the jobs down and saves before saying yes, and the quit that follows is let through', async () => {
        const order: string[] = [];
        const { guard, quit, shutdown, save } = setup([job('Install A')], 'quit');
        shutdown.mockImplementation(async () => {
            order.push('shutdown');
            return 1;
        });
        save.mockImplementation(() => order.push('save'));
        expect(await guard.settle()).toBe(true);
        expect(order).toEqual(['shutdown', 'shutdown', 'save']);
        expect(quit).not.toHaveBeenCalled();
        expect(guard.request()).toBe(true);
    });

    it('shares one question with a window close made meanwhile', async () => {
        const { guard, confirm, quit } = setup([job('Install A')], 'quit');
        const settled = guard.settle();
        expect(guard.request()).toBe(false);
        expect(await settled).toBe(true);
        await flush();
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(quit).not.toHaveBeenCalled();
    });
});

describe('a quit that was let through but did not happen', () => {
    afterEach(() => vi.useRealTimers());

    it('is guarded again when the installer fails (release), and jobs may start again', async () => {
        const { guard, confirm, resume, state } = setup([job('Install A')], 'quit');
        expect(await guard.settle()).toBe(true);
        expect(guard.request()).toBe(true);
        // the installer could not be started: the app goes on running
        guard.release();
        expect(resume).toHaveBeenCalledTimes(1);
        state.jobs = [job('Install B')];
        expect(guard.request()).toBe(false);
        await flush();
        expect(confirm).toHaveBeenCalledTimes(2);
        expect(confirm).toHaveBeenLastCalledWith([expect.objectContaining({ title: 'Install B' })]);
    });

    it('is guarded again by itself when the app is still running a while later', async () => {
        vi.useFakeTimers();
        const { guard, resume, state } = setup([job('Install A')], 'quit');
        expect(await guard.settle()).toBe(true);
        state.jobs = [job('Install B')];
        await vi.advanceTimersByTimeAsync(QUIT_EXPECTED_MS - 1);
        expect(guard.request()).toBe(true);
        expect(resume).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        expect(resume).toHaveBeenCalledTimes(1);
        expect(guard.request()).toBe(false);
    });

    it('refuses jobs from the moment it shuts them down until it is released', async () => {
        const jobs = createJobsService({ events: { emit: () => undefined }, logger: nullLogger });
        const guard = createQuitGuard({ jobs, confirm: vi.fn(async () => 'quit' as const), quit: vi.fn(), save: vi.fn(), logger: nullLogger, graceMs: 10 });
        expect(await guard.settle()).toBe(true);
        const task = vi.fn(async () => undefined);
        await expect(jobs.start({ kind: 'install', title: 'late' }, task).done).rejects.toMatchObject({ code: 'CANCELLED' });
        expect(task).not.toHaveBeenCalled();
        guard.release();
        await jobs.start({ kind: 'install', title: 'after' }, task).done;
        expect(task).toHaveBeenCalledTimes(1);
    });
});

describe('game folders written to without a job', () => {
    const unlockable = (locks: KeyedMutex) => {
        let unlock!: () => void;
        const done = locks.run('game', () => new Promise<void>((resolve) => (unlock = resolve)));
        return { unlock: () => unlock(), done };
    };

    it('holds the quit without asking, and quits once the write is done', async () => {
        const locks = new KeyedMutex();
        const { unlock, done } = unlockable(locks);
        await flush();
        const quit = vi.fn();
        const confirm = vi.fn(async () => 'wait' as const);
        const guard = createQuitGuard({ jobs: { list: () => [], shutdown: async () => 0, resume: () => undefined }, locks, confirm, quit, save: vi.fn(), logger: nullLogger, locksMs: 5_000 });
        expect(guard.request()).toBe(false);
        await flush();
        expect(quit).not.toHaveBeenCalled();
        unlock();
        await done;
        await flush();
        expect(confirm).not.toHaveBeenCalled();
        expect(quit).toHaveBeenCalledTimes(1);
        expect(guard.request()).toBe(true);
    });

    it('stops waiting after a while', async () => {
        const locks = new KeyedMutex();
        const { unlock } = unlockable(locks);
        await flush();
        const quit = vi.fn();
        const guard = createQuitGuard({ jobs: { list: () => [], shutdown: async () => 0, resume: () => undefined }, locks, confirm: vi.fn(async () => 'wait' as const), quit, save: vi.fn(), logger: nullLogger, locksMs: 20 });
        expect(guard.request()).toBe(false);
        await new Promise((resolve) => setTimeout(resolve, 60));
        expect(quit).toHaveBeenCalledTimes(1);
        unlock();
    });

    it('lets the update installer wait for it too', async () => {
        const locks = new KeyedMutex();
        const { unlock } = unlockable(locks);
        await flush();
        const guard = createQuitGuard({ jobs: { list: () => [], shutdown: async () => 0, resume: () => undefined }, locks, confirm: vi.fn(async () => 'wait' as const), quit: vi.fn(), save: vi.fn(), logger: nullLogger, locksMs: 5_000 });
        let settled = false;
        const settling = guard.settle().then((agreed) => {
            settled = true;
            return agreed;
        });
        await flush();
        expect(settled).toBe(false);
        unlock();
        expect(await settling).toBe(true);
    });
});

describe('QuitGuard.endSession (Windows shutdown or log-off)', () => {
    it('aborts the running jobs and saves before it returns, without asking', async () => {
        const jobs = createJobsService({ events: { emit: () => undefined }, logger: nullLogger });
        let signal!: AbortSignal;
        const { done } = jobs.start({ kind: 'install', title: 'Install A' }, (c) => {
            signal = c.signal;
            return new Promise<void>((_resolve, reject) => c.signal.addEventListener('abort', () => reject(new AppError('CANCELLED', 'Cancelled'))));
        });
        done.catch(() => undefined);
        const confirm = vi.fn(async () => 'wait' as const);
        const save = vi.fn();
        const guard = createQuitGuard({ jobs, confirm, quit: vi.fn(), save, logger: nullLogger, graceMs: 10 });
        guard.endSession();
        expect(signal.aborted).toBe(true);
        expect(save).toHaveBeenCalledTimes(1);
        expect(confirm).not.toHaveBeenCalled();
        expect(guard.request()).toBe(true);
        await flush();
        expect(jobs.list()[0]?.state).toBe('cancelled');
    });

    it('still aborts the jobs when saving fails', () => {
        const { guard, save, shutdown } = setup([job('Install A')], 'wait');
        save.mockImplementation(() => {
            throw new Error('disk full');
        });
        expect(() => guard.endSession()).not.toThrow();
        expect(shutdown).toHaveBeenCalledTimes(1);
    });
});

describe('quitMessage', () => {
    it('names the running tasks', () => {
        expect(quitMessage([job('Install A')])).toMatchObject({ message: 'A task is still running', detail: expect.stringContaining('• Install A') });
        const many = quitMessage(Array.from({ length: 7 }, (_, i) => job(`Job ${i}`)));
        expect(many.message).toBe('7 tasks are still running');
        expect(many.detail).toContain('• and 2 more');
    });
});
