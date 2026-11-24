import { randomUUID } from 'node:crypto';
import { AppError } from '@shared/errors';
import type { Job, JobLogLine, JobRef } from '@shared/types';
import type { EventBus, JobContext, JobSpec, JobsService, Logger } from '../core';

const MAX_LOG_LINES = 200;
const MAX_FINISHED_JOBS = 30;
const PROGRESS_INTERVAL_MS = 100;

interface Entry {
    job: Job;
    controller: AbortController;
    lastEmit: number;
    timer: NodeJS.Timeout | null;
}

export function createJobsService(deps: { events: EventBus; logger: Logger }): JobsService {
    const log = deps.logger.child('jobs');
    const entries = new Map<string, Entry>();

    const snapshot = (job: Job): Job => ({ ...job, log: [...job.log] });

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
                modloaderKind: spec.modloaderKind ?? null,
                title: spec.title,
                gameId: spec.gameId ?? null,
                state: 'running',
                progress: null,
                detail: null,
                cancellable: spec.cancellable ?? true,
                error: null,
                log: [],
                createdAt: new Date().toISOString(),
                finishedAt: null,
            };
            const entry: Entry = { job, controller, lastEmit: 0, timer: null };
            entries.set(job.id, entry);

            const ctx: JobContext = {
                jobId: job.id,
                signal: controller.signal,
                progress(fraction, detail) {
                    job.progress = fraction === null ? null : Math.min(1, Math.max(0, fraction));
                    if (detail !== undefined) job.detail = detail;
                    emitThrottled(entry);
                },
                log(text, level: JobLogLine['level'] = 'info') {
                    job.log.push({ at: new Date().toISOString(), level, text });
                    if (job.log.length > MAX_LOG_LINES) job.log.splice(0, job.log.length - MAX_LOG_LINES);
                    log[level](`[${job.title}] ${text}`);
                    emitThrottled(entry);
                },
                throwIfCancelled() {
                    if (controller.signal.aborted) throw new AppError('CANCELLED', 'Cancelled');
                },
            };

            emitNow(entry);
            log.info(`start ${job.kind}: ${job.title}`);

            const done = (async () => task(ctx))().then(
                (value) => {
                    job.state = 'done';
                    job.progress = 1;
                    return value;
                },
                (error: unknown) => {
                    const appError = controller.signal.aborted ? new AppError('CANCELLED', 'Cancelled') : AppError.from(error);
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
            done.then(settle, settle);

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

        dismiss(jobId: string): void {
            const entry = entries.get(jobId);
            if (!entry || entry.job.finishedAt === null) return;
            entries.delete(jobId);
            deps.events.emit('jobs.removed', { jobId });
        },
    };
}
