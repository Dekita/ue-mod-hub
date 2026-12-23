/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/shell/Jobs.tsx
* 
* Jobs button and dialog listing background jobs with their state, progress and cancel actions.
* 
*/
import { useState } from 'react';
import type { Job } from '@shared/types';
import { Badge, BlockButton, Button, Dialog, EmptyState, ProgressBar, Spinner, Tooltip, confirm } from '@/components/ui';
import type { Tone } from '@/components/ui';
import { PlainText } from '@/components/safe/PlainText';
import { stripBidiControls } from '@/components/safe/entities';
import { isJobActive, useCommandMutation, useJobs, useUiStore } from '@/data';
import { cn } from '@/lib/cn';
import { formatRelative } from '@/lib/format';
import { useI18n } from '@/i18n';

const STATE_TONE: Record<Job['state'], Tone> = { running: 'primary', done: 'success', failed: 'danger', cancelled: 'neutral' };
const isActive = isJobActive;

/** Average progress of the running jobs, or null when any of them is indeterminate. */
function overallProgress(active: Job[]): number | null {
    if (!active.length || active.some((j) => j.progress === null)) return null;
    return active.reduce((sum, j) => sum + (j.progress ?? 0), 0) / active.length;
}

/**
 * Top-nav centre block while work is running ("2 tasks running" + a slim meter), or after a task
 * failed. Opens the jobs dialog. Renders nothing when idle.
 */
export function JobsButton() {
    const { t } = useI18n();
    const jobs = useJobs().data ?? [];
    const open = useUiStore((s) => s.activityOpen);
    const setOpen = useUiStore((s) => s.setActivityOpen);
    const active = jobs.filter(isActive);
    const failed = jobs.filter((j) => j.state === 'failed').length;
    const label = active.length ? t('activity.running', { count: active.length }) : t('activity.failedCount', { count: failed });
    return (
        <>
            {active.length || failed ? (
            <Tooltip content={t('tips.jobs.open')} side="bottom">
                <button
                    type="button"
                    onClick={() => setOpen(true)}
                    aria-haspopup="dialog"
                    className={cn('umh-blk umh-blk-xs umh-blk-row min-w-[180px] animate-fade-in gap-2.5', !active.length && 'umh-blk-danger')}
                >
                    {active.length ? <Spinner size="sm" className="text-acc-text" /> : null}
                    <span className="flex min-w-0 flex-1 flex-col items-stretch gap-1 text-left">
                        <span className="umh-blk-title">{label}</span>
                        {active.length ? <ProgressBar value={overallProgress(active)} size="xs" label={label} /> : null}
                    </span>
                </button>
            </Tooltip>
            ) : null}
            <JobsDialog open={open} onOpenChange={setOpen} />
        </>
    );
}

function JobsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
    const { t } = useI18n();
    const jobs = useJobs();
    const dismiss = useCommandMutation('jobs.dismiss');
    const list = [...(jobs.data ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const active = list.filter(isActive);
    const finished = list.filter((j) => !isActive(j));

    return (
        <Dialog
            open={open}
            onOpenChange={onOpenChange}
            size="lg"
            title={t('activity.title')}
            description={t('activity.dialogDescription')}
            footer={
                // The header's ✕ closes; the footer only carries the list action.
                finished.length ? (
                    <BlockButton size="sm" tooltip={t('tips.jobs.clearFinished')} title={t('activity.clearFinished')} onClick={() => void Promise.all(finished.map((j) => dismiss.mutateAsync({ jobId: j.id }).catch(() => undefined)))} />
                ) : undefined
            }
        >
            {list.length === 0 ? (
                <EmptyState size="sm" title={t('activity.empty')} description={t('activity.emptyHint')} />
            ) : (
                <div className="flex flex-col gap-5">
                    {active.length ? <JobSection title={t('activity.sections.active')} jobs={active} /> : null}
                    {finished.length ? <JobSection title={t('activity.sections.finished')} jobs={finished} /> : null}
                </div>
            )}
        </Dialog>
    );
}

function JobSection({ title, jobs }: { title: string; jobs: Job[] }) {
    return (
        <section aria-label={title}>
            <h3 className="umh-h3 mb-2 text-heading">{title}</h3>
            <ul className="flex flex-col gap-3">
                {jobs.map((job) => (
                    <JobRow key={job.id} job={job} />
                ))}
            </ul>
        </section>
    );
}

function JobRow({ job }: { job: Job }) {
    const { t, locale } = useI18n();
    const [showLog, setShowLog] = useState(job.state === 'failed');
    const cancel = useCommandMutation('jobs.cancel');
    const dismiss = useCommandMutation('jobs.dismiss');
    const active = isActive(job);
    const logId = `job-log-${job.id}`;
    // Titles and log lines carry mod and file names from outside: shown as plain text, bidi controls stripped.
    const title = stripBidiControls(job.title);

    const onCancel = async () => {
        const ok = await confirm({
            title: t('activity.cancelConfirm', { title }),
            description: t('activity.cancelConfirmBody'),
            confirmLabel: t('activity.cancel'),
            cancelLabel: t('activity.keepRunning'),
            tone: 'danger',
        });
        if (ok) cancel.mutate({ jobId: job.id });
    };

    return (
        <li className={cn('umh-card px-4 py-3', job.state === 'failed' && 'border-danger')}>
            <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                    <PlainText as="p" text={job.title} className="text-[1rem] leading-snug font-extrabold text-heading" />
                    <p className="mt-0.5 text-sm text-muted">
                        <Badge tone={STATE_TONE[job.state]} className="text-sm">
                            {t(`activity.states.${job.state}`)}
                        </Badge>
                        {' · '}
                        {t(`activity.kinds.${job.kind}`)}
                        {job.finishedAt ? ` · ${formatRelative(job.finishedAt, locale)}` : null}
                    </p>
                </div>
                {active && job.cancellable ? (
                    <BlockButton size="xs" variant="danger" tooltip={t('tips.jobs.cancel')} title={t('activity.cancel')} onClick={() => void onCancel()} loading={cancel.isPending} />
                ) : !active ? (
                    <BlockButton size="xs" tooltip={t('tips.jobs.dismiss')} title={t('activity.dismiss')} onClick={() => dismiss.mutate({ jobId: job.id })} loading={dismiss.isPending} />
                ) : null}
            </div>
            {active ? (
                <div className="mt-2.5">
                    <ProgressBar value={job.progress} size="md" label={title} />
                    <div className="mt-1 flex justify-between gap-3 text-sm text-muted tabular">
                        <PlainText text={job.detail} className="truncate" />
                        {job.progress !== null && job.state === 'running' ? <span className="font-bold text-text">{Math.round(job.progress * 100)}%</span> : null}
                    </div>
                </div>
            ) : null}
            {job.error ? <PlainText as="p" text={job.error.message} className="selectable mt-2 text-sm font-semibold text-danger-ink" /> : null}
            <Button variant="link" onClick={() => setShowLog((v) => !v)} aria-expanded={showLog} aria-controls={logId} className="mt-2">
                {showLog ? t('activity.hideLog') : t('activity.showLog')}
            </Button>
            {showLog ? (
                <ol id={logId} className="umh-inset selectable mt-2 max-h-44 overflow-y-auto px-3 py-2 font-mono text-xs leading-relaxed">
                    {job.log.length === 0 ? <li className="text-muted">{t('activity.noLog')}</li> : null}
                    {job.log.map((line, i) => (
                        <li key={i} className={cn('break-words', line.level === 'error' ? 'text-danger-ink' : line.level === 'warn' ? 'text-warning-ink' : 'text-muted')}>
                            <span className="text-muted">{new Date(line.at).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' })} </span>
                            <PlainText text={line.text} />
                        </li>
                    ))}
                </ol>
            ) : null}
        </li>
    );
}
