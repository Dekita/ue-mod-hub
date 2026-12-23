/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/base/jobs.ts
* 
* Tracks long-running jobs with progress, log lines, cancellation and a bounded history of finished
* jobs.
* 
*/
import { randomUUID } from 'node:crypto';
import { AppError } from '@shared/errors';
import type { Job, JobLogLine, JobRef } from '@shared/types';
import type { EventBus, JobContext, JobSpec, JobsService, Logger } from '../core';

const MAX_LOG_LINES = 200;
const MAX_FINISHED_JOBS = 30;
const PROGRESS_INTERVAL_MS = 100;

interface Entry {
    job: Job;
    /** Settles the open question (see JobContext.ask). */
    answer: ((choice: string) => void) | null;
    /** Questions asked while another was open; each is shown when the one before it is settled. */
    queued: (() => void)[];
    /** Resolves once the task has ended, whatever the outcome. */
    settled: Promise<void>;
    /** Set the moment the task ends: nothing it still does afterwards changes the job. */
    sealed: boolean;
    /** Rejects the open question (see JobContext.ask); set while one is open. */
    dropQuestion: (() => void) | null;
    controller: AbortController;
    lastEmit: number;
    timer: NodeJS.Timeout | null;
}

/**
 * Whether an error is the job being cancelled rather than something going wrong: a CANCELLED
 * error or an abort error, itself or as the cause of the error that was thrown.
 */
function isCancellation(error: unknown): boolean {
    for (let current = error, depth = 0; current instanceof Error && depth < 8; current = current.cause, depth++) {
        if (current instanceof AppError ? current.code === 'CANCELLED' : current.name === 'AbortError') return true;
    }
    return false;
}

/** The jobs service as whoever created it holds it: with what only the quit path may do. */
export interface JobsHost extends JobsService {
    /**
     * Lets jobs start again after `shutdown`: the quit it prepared for did not happen (the update
     * installer failed to start, something else called the quit off).
     */
    resume(): void;
}

export function createJobsService(deps: { events: EventBus; logger: Logger }): JobsHost {
    const log = deps.logger.child('jobs');
    const entries = new Map<string, Entry>();
    /** Set by `shutdown`: the app is about to go, so a job started now ends at once as cancelled. */
    let closing = false;

    const snapshot = (job: Job): Job => ({ ...job, subject: job.subject ? structuredClone(job.subject) : null, log: [...job.log], notices: [...job.notices], question: job.question ? { ...job.question, details: [...job.question.details], choices: [...job.question.choices] } : null });

    const emitNow = (entry: Entry): void => {
        if (entry.timer) clearTimeout(entry.timer);
        entry.timer = null;
        entry.lastEmit = Date.now();
        deps.events.emit('jobs.updated', snapshot(entry.job));
    };

    const emitThrottled = (entry: Entry): void => {
        const wait = PROGRESS_INTERVAL_MS - (Date.now() - entry.lastEmit);
        if (wait <= 0) return emitNow(entry);
        entry.timer ??= setTimeout(() => emitNow(entry), wait);
    };

    const prune = (): void => {
        const finished = [...entries.values()].filter((e) => e.job.finishedAt !== null);
        finished.sort((a, b) => (a.job.finishedAt ?? '').localeCompare(b.job.finishedAt ?? ''));
        while (finished.length > MAX_FINISHED_JOBS) {
            const oldest = finished.shift();
            if (!oldest) break;
            entries.delete(oldest.job.id);
            deps.events.emit('jobs.removed', { jobId: oldest.job.id });
        }
    };

    return {
        start<T>(spec: JobSpec, task: (ctx: JobContext) => Promise<T>): { ref: JobRef; done: Promise<T> } {
            const controller = new AbortController();
            const job: Job = {
                id: randomUUID(),
                kind: spec.kind,
                subject: spec.subject ? structuredClone(spec.subject) : null,
                title: spec.title,
                gameId: spec.gameId ?? null,
                state: 'running',
                progress: null,
                detail: null,
                cancellable: spec.cancellable ?? true,
                error: null,
                log: [],
                notices: [],
                question: null,
                createdAt: new Date().toISOString(),
                finishedAt: null,
            };
            const entry: Entry = { job, controller, lastEmit: 0, timer: null, answer: null, queued: [], settled: Promise.resolve(), sealed: false, dropQuestion: null };
            entries.set(job.id, entry);

            const ctx: JobContext = {
                jobId: job.id,
                signal: controller.signal,
                progress(fraction, detail) {
                    if (entry.sealed) return;
                    job.progress = fraction === null ? null : Math.min(1, Math.max(0, fraction));
                    if (detail !== undefined) job.detail = detail;
                    emitThrottled(entry);
                },
                log(text, level: JobLogLine['level'] = 'info') {
                    if (entry.sealed) return;
                    job.log.push({ at: new Date().toISOString(), level, text });
                    if (job.log.length > MAX_LOG_LINES) job.log.splice(0, job.log.length - MAX_LOG_LINES);
                    log[level](`[${job.title}] ${text}`);
                    emitThrottled(entry);
                },
                notice(text) {
                    if (entry.sealed) return;
                    if (job.notices.length < 10) job.notices.push(text);
                    ctx.log(text, 'warn');
                },
                ask(question) {
                    if (controller.signal.aborted || entry.sealed) return Promise.reject(new AppError('CANCELLED', 'Cancelled'));
                    return new Promise<string>((resolve, reject) => {
                        // One question is open at a time: a second one waits its turn rather than replacing the first.
                        const next = (): void => entry.queued.shift()?.();
                        const open = (): void => {
                            if (controller.signal.aborted || entry.sealed) {
                                reject(new AppError('CANCELLED', 'Cancelled'));
                                next();
                                return;
                            }
                            const id = randomUUID();
                            const before = job.detail;
                            const settle = (): void => {
                                job.question = null;
                                job.detail = before;
                                entry.answer = null;
                                entry.dropQuestion = null;
                                controller.signal.removeEventListener('abort', onAbort);
                                // A finished job has had its last update (see seal).
                                if (!entry.sealed) emitNow(entry);
                            };
                            const onAbort = (): void => {
                                settle();
                                reject(new AppError('CANCELLED', 'Cancelled'));
                                next();
                            };
                            controller.signal.addEventListener('abort', onAbort, { once: true });
                            entry.dropQuestion = onAbort;
                            entry.answer = (choice) => {
                                settle();
                                log.info(`[${job.title}] chose ${choice}`);
                                resolve(choice);
                                next();
                            };
                            job.question = { ...question, id };
                            job.detail = 'Waiting for your choice';
                            emitNow(entry);
                        };
                        if (job.question) entry.queued.push(open);
                        else open();
                    });
                },
                throwIfCancelled() {
                    if (controller.signal.aborted) throw new AppError('CANCELLED', 'Cancelled');
                },
            };

            // A job started under a quit would not be in what the quit waited for, and would be cut off
            // unasked: it is recorded and ends as cancelled without its task ever running.
            const refused = closing;
            if (refused) controller.abort();

            emitNow(entry);
            log.info(refused ? `not starting ${job.kind} while the app is closing: ${job.title}` : `start ${job.kind}: ${job.title}`);

            // The task has ended: from here the job no longer changes, whatever the task left running
            // (a late progress call, a log line, a question nobody waits for any more).
            const seal = (): void => {
                entry.sealed = true;
                if (entry.timer) clearTimeout(entry.timer);
                entry.timer = null;
                // Rejects the open question, which hands over to each one waiting behind it in turn.
                entry.dropQuestion?.();
            };

            const done = (async () => {
                if (refused) throw new AppError('CANCELLED', 'Cancelled');
                return task(ctx);
            })().then(
                (value) => {
                    seal();
                    job.state = 'done';
                    job.progress = 1;
                    return value;
                },
                (error: unknown) => {
                    seal();
                    // An aborted job counts as cancelled only when being cancelled is what ended it. One that
                    // failed for another reason on the way out (a rollback that could not put a file back)
                    // keeps that error, so it is shown and logged.
                    const appError = controller.signal.aborted && isCancellation(error) ? new AppError('CANCELLED', 'Cancelled') : AppError.from(error);
                    job.state = appError.code === 'CANCELLED' ? 'cancelled' : 'failed';
                    job.error = appError.toJSON();
                    if (job.state === 'failed') {
                        job.log.push({ at: new Date().toISOString(), level: 'error', text: appError.message });
                        log.error(`${job.kind} failed: ${job.title}`, error);
                    }
                    throw appError;
                },
            );
            const settle = (): void => {
                job.finishedAt = new Date().toISOString();
                job.cancellable = false;
                emitNow(entry);
                prune();
            };
            entry.settled = done.then(settle, settle);

            return { ref: { jobId: job.id }, done };
        },

        list(): Job[] {
            return [...entries.values()].map((e) => snapshot(e.job)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        },

        cancel(jobId: string): void {
            const entry = entries.get(jobId);
            if (!entry || entry.job.finishedAt !== null || !entry.job.cancellable) return;
            entry.controller.abort();
        },

        answer(jobId: string, questionId: string, choice: string): void {
            const entry = entries.get(jobId);
            const question = entry?.job.question;
            if (!entry?.answer || !question || question.id !== questionId || !question.choices.some((c) => c.id === choice)) return;
            entry.answer(choice);
        },

        async shutdown(graceMs: number): Promise<number> {
            closing = true;
            const running = [...entries.values()].filter((e) => e.job.finishedAt === null);
            if (running.length === 0) return 0;
            for (const entry of running) if (entry.job.cancellable) entry.controller.abort();
            let timer: NodeJS.Timeout | null = null;
            const grace = new Promise<void>((resolve) => {
                timer = setTimeout(resolve, graceMs);
            });
            await Promise.race([Promise.all(running.map((e) => e.settled)), grace]);
            if (timer) clearTimeout(timer);
            const left = running.filter((e) => e.job.finishedAt === null);
            if (left.length > 0) log.warn(`${left.length} job(s) still running at quit: ${left.map((e) => e.job.title).join(', ')}`);
            return left.length;
        },

        resume(): void {
            closing = false;
        },

        dismiss(jobId: string): void {
            const entry = entries.get(jobId);
            if (!entry || entry.job.finishedAt === null) return;
            entries.delete(jobId);
            deps.events.emit('jobs.removed', { jobId });
        },
    };
}
