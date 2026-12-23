/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/base/jobs.test.ts
*
* Tests for the jobs service: questions asked one at a time, how a job ends, and shutting down for a quit.
*
*/
import { describe, expect, it } from 'vitest';
import { AppError } from '@shared/errors';
import type { Job } from '@shared/types';
import type { JobContext } from '../core';
import { createJobsService } from './jobs';
import { nullLogger } from './logger';

const service = () => createJobsService({ events: { emit: () => undefined }, logger: nullLogger });
const question = (title: string): Parameters<JobContext['ask']>[0] => ({ title, body: '', details: [], choices: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }], defaultChoice: 'yes' });
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('JobContext.ask', () => {
    it('keeps a second question waiting until the first is answered, instead of replacing it', async () => {
        const jobs = service();
        let ctx!: JobContext;
        const { ref, done } = jobs.start({ kind: 'install', title: 'job' }, async (c) => {
            ctx = c;
            return Promise.all([c.ask(question('first')), c.ask(question('second'))]);
        });
        await tick();
        const open = () => jobs.list()[0]?.question;
        const first = open();
        expect(first?.title).toBe('first');
        jobs.answer(ref.jobId, first!.id, 'yes');
        await tick();
        const second = open();
        expect(second?.title).toBe('second');
        expect(second?.id).not.toBe(first?.id);
        jobs.answer(ref.jobId, second!.id, 'no');
        expect(await done).toEqual(['yes', 'no']);
        expect(open()).toBeNull();
        expect(ctx.jobId).toBe(ref.jobId);
    });

    it('rejects the open and the waiting questions when the job is cancelled', async () => {
        const jobs = service();
        const results: unknown[] = [];
        const { ref, done } = jobs.start({ kind: 'install', title: 'job' }, async (c) => {
            const settled = await Promise.allSettled([c.ask(question('first')), c.ask(question('second'))]);
            results.push(...settled.map((s) => (s.status === 'rejected' ? (s.reason as AppError).code : s.value)));
            c.throwIfCancelled();
        });
        await tick();
        jobs.cancel(ref.jobId);
        await expect(done).rejects.toMatchObject({ code: 'CANCELLED' });
        expect(results).toEqual(['CANCELLED', 'CANCELLED']);
        expect(jobs.list()[0]?.question).toBeNull();
    });
});

describe('JobsService.shutdown', () => {
    it('aborts running jobs and waits for them to unwind', async () => {
        const jobs = service();
        let unwound = false;
        const { done } = jobs.start({ kind: 'install', title: 'job' }, (c) =>
            new Promise<void>((_resolve, reject) => {
                c.signal.addEventListener('abort', () =>
                    setTimeout(() => {
                        unwound = true;
                        reject(new AppError('CANCELLED', 'Cancelled'));
                    }, 20),
                );
            }),
        );
        done.catch(() => undefined);
        expect(await jobs.shutdown(2_000)).toBe(0);
        expect(unwound).toBe(true);
        expect(jobs.list()[0]?.state).toBe('cancelled');
    });

    it('gives up after the grace period and says how many are left; a job that cannot be cancelled is not aborted', async () => {
        const jobs = service();
        let aborted = false;
        let finish!: () => void;
        const { done } = jobs.start({ kind: 'install', title: 'stubborn', cancellable: false }, (c) => {
            c.signal.addEventListener('abort', () => {
                aborted = true;
            });
            return new Promise<void>((resolve) => {
                finish = resolve;
            });
        });
        expect(await jobs.shutdown(20)).toBe(1);
        expect(aborted).toBe(false);
        finish();
        await done;
        expect(await jobs.shutdown(20)).toBe(0);
    });

    it('does not run a job started after it, which ends as cancelled, until jobs are resumed', async () => {
        const jobs = service();
        expect(await jobs.shutdown(20)).toBe(0);
        let ran = 0;
        const late = jobs.start({ kind: 'install', title: 'late' }, async () => void ran++);
        await expect(late.done).rejects.toMatchObject({ code: 'CANCELLED' });
        expect(ran).toBe(0);
        expect(jobs.list().map((job) => [job.title, job.state, job.finishedAt !== null])).toEqual([['late', 'cancelled', true]]);
        // nothing is left running for the next shutdown to wait for
        expect(await jobs.shutdown(20)).toBe(0);
        jobs.resume();
        await jobs.start({ kind: 'install', title: 'after' }, async () => void ran++).done;
        expect(ran).toBe(1);
    });
});

describe('a job that ends', () => {
    it('keeps the real error when it fails while being cancelled, and is cancelled only by a cancellation', async () => {
        const jobs = service();
        const failing = jobs.start({ kind: 'install', title: 'rollback fails' }, (c) =>
            new Promise<void>((_resolve, reject) => {
                c.signal.addEventListener('abort', () => reject(new AppError('IO', 'Could not put back mod.pak')));
            }),
        );
        const wrapped = jobs.start({ kind: 'install', title: 'abort wrapped' }, (c) =>
            new Promise<void>((_resolve, reject) => {
                c.signal.addEventListener('abort', () => reject(new Error('download stopped', { cause: new DOMException('aborted', 'AbortError') })));
            }),
        );
        jobs.cancel(failing.ref.jobId);
        jobs.cancel(wrapped.ref.jobId);
        await expect(failing.done).rejects.toMatchObject({ code: 'IO', message: 'Could not put back mod.pak' });
        await expect(wrapped.done).rejects.toMatchObject({ code: 'CANCELLED' });
        const [first, second] = jobs.list();
        expect(first).toMatchObject({ state: 'failed', error: { code: 'IO', message: 'Could not put back mod.pak' } });
        expect(first?.log.at(-1)).toMatchObject({ level: 'error', text: 'Could not put back mod.pak' });
        expect(second).toMatchObject({ state: 'cancelled', error: { code: 'CANCELLED' } });
    });

    it('ignores what the task still does afterwards', async () => {
        const updates: Job[] = [];
        const jobs = createJobsService({ events: { emit: (event, payload) => void (event === 'jobs.updated' && updates.push(payload as Job)) }, logger: nullLogger });
        let ctx!: JobContext;
        let dangling!: Promise<string>;
        const { done } = jobs.start({ kind: 'install', title: 'job' }, async (c) => {
            ctx = c;
            c.progress(0.5, 'half way');
            // asked, never waited for
            dangling = c.ask(question('left open'));
            dangling.catch(() => undefined);
        });
        await done;
        await tick();
        const finished = jobs.list()[0];
        expect(finished).toMatchObject({ state: 'done', progress: 1, question: null });
        expect(finished?.finishedAt).not.toBeNull();
        await expect(dangling).rejects.toMatchObject({ code: 'CANCELLED' });

        const emittedBefore = updates.length;
        ctx.progress(0.1, 'late');
        ctx.log('late line');
        ctx.notice('late notice');
        await expect(ctx.ask(question('late'))).rejects.toMatchObject({ code: 'CANCELLED' });
        await new Promise((resolve) => setTimeout(resolve, 150));
        expect(jobs.list()[0]).toEqual(finished);
        expect(updates.length).toBe(emittedBefore);
        expect(updates.at(-1)).toMatchObject({ state: 'done', question: null });
    });
});

describe('Job.subject', () => {
    it('says what the job works on, starts running, and is null when nothing was named', async () => {
        const jobs = service();
        const subject = { kind: 'nexusFile' as const, gameId: 'g', modId: 5, fileId: 50 };
        const named = jobs.start({ kind: 'install', title: 'named', gameId: 'g', subject }, async () => undefined);
        const plain = jobs.start({ kind: 'repair', title: 'plain' }, async () => undefined);
        const [first, second] = jobs.list();
        expect(first).toMatchObject({ state: 'running', subject });
        expect(second?.subject).toBeNull();
        // A snapshot: changing it (or the spec) does not change the job.
        (first!.subject as { modId: number }).modId = 6;
        subject.fileId = 51;
        expect(jobs.list()[0]?.subject).toEqual({ kind: 'nexusFile', gameId: 'g', modId: 5, fileId: 50 });
        await Promise.all([named.done, plain.done]);
        expect(jobs.list().map((job) => job.state)).toEqual(['done', 'done']);
    });
});
