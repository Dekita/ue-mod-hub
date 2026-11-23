import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, ChevronDown, CircleSlash, Download, ListChecks, Package, Wrench, X, XCircle, Cog } from 'lucide-react';
import type { Job } from '@shared/types';
import { Badge, Button, EmptyState, IconButton, ProgressBar, Spinner, confirm } from '@/components/ui';
import type { Tone } from '@/components/ui';
import { useCommandMutation, useJobs, useUiStore } from '@/data';
import { cn } from '@/lib/cn';
import { formatRelative } from '@/lib/format';
import { useI18n } from '@/i18n';

const KIND_ICON = { download: Download, install: Package, modloader: Cog, modlist: ListChecks, repair: Wrench } as const;
const STATE_TONE: Record<Job['state'], Tone> = { queued: 'neutral', running: 'primary', done: 'success', failed: 'danger', cancelled: 'neutral' };
const isActive = (job: Job) => job.state === 'running' || job.state === 'queued';

function JobCard({ job }: { job: Job }) {
    const { t, locale } = useI18n();
    const [showLog, setShowLog] = useState(job.state === 'failed');
    const cancel = useCommandMutation('jobs.cancel');
    const dismiss = useCommandMutation('jobs.dismiss');
    const Icon = KIND_ICON[job.kind];
    const active = isActive(job);
    const logId = `job-log-${job.id}`;

    const onCancel = async () => {
        const ok = await confirm({
            title: t('activity.cancelConfirm', { title: job.title }),
            description: t('activity.cancelConfirmBody'),
            confirmLabel: t('activity.cancel'),
            cancelLabel: t('activity.keepRunning'),
            tone: 'danger',
        });
        if (ok) cancel.mutate({ jobId: job.id });
    };

    return (
        <li className={cn('rounded-lg border bg-surface-2 p-3', job.state === 'failed' ? 'border-danger/45' : 'border-line')}>
            <div className="flex items-start gap-2.5">
                <div
                    className={cn(
                        'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md',
                        job.state === 'done' ? 'bg-success/15 text-success-ink' : job.state === 'failed' ? 'bg-danger/15 text-danger-ink' : 'bg-surface-3 text-fg-muted',
                    )}
                >
                    {job.state === 'done' ? (
                        <CheckCircle2 className="size-4" aria-hidden />
                    ) : job.state === 'failed' ? (
                        <XCircle className="size-4" aria-hidden />
                    ) : job.state === 'cancelled' ? (
                        <CircleSlash className="size-4" aria-hidden />
                    ) : (
                        <Icon className="size-4" aria-hidden />
                    )}
                </div>
                <div className="min-w-0 flex-1">
                    <div className="flex items-start gap-2">
                        <p className="min-w-0 flex-1 text-sm leading-snug font-medium break-words text-fg">{job.title}</p>
                        {active && job.cancellable ? (
                            <IconButton icon={X} label={t('activity.cancel')} size="xs" onClick={onCancel} loading={cancel.isPending} />
                        ) : !active ? (
                            <IconButton icon={X} label={t('activity.dismiss')} size="xs" onClick={() => dismiss.mutate({ jobId: job.id })} loading={dismiss.isPending} />
                        ) : null}
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-2xs text-fg-muted">
                        <Badge tone={STATE_TONE[job.state]}>{t(`activity.states.${job.state}`)}</Badge>
                        <span>{t(`activity.kinds.${job.kind}`)}</span>
                        {job.finishedAt ? <span className="truncate">· {formatRelative(job.finishedAt, locale)}</span> : null}
                    </div>
                    {active ? (
                        <div className="mt-2">
                            <ProgressBar value={job.state === 'queued' ? null : job.progress} label={job.title} />
                            <div className="mt-1 flex justify-between gap-2 text-2xs text-fg-muted tabular">
                                <span className="truncate">{job.state === 'queued' ? t('activity.queued') : job.detail}</span>
                                {job.progress !== null && job.state === 'running' ? <span>{Math.round(job.progress * 100)}%</span> : null}
                            </div>
                        </div>
                    ) : null}
                    {job.error ? <p className="mt-2 text-xs break-words text-danger-ink selectable">{job.error.message}</p> : null}
                    <button
                        type="button"
                        onClick={() => setShowLog((v) => !v)}
                        aria-expanded={showLog}
                        aria-controls={logId}
                        className="mt-2 inline-flex items-center gap-1 text-2xs font-medium text-fg-muted hover:text-fg focus-visible:outline-2 focus-visible:outline-focus"
                    >
                        <ChevronDown className={cn('size-3 transition-transform', showLog && 'rotate-180')} aria-hidden />
                        {showLog ? t('activity.hideLog') : t('activity.showLog')}
                    </button>
                    {showLog ? (
                        <ol id={logId} className="selectable mt-1.5 max-h-40 overflow-y-auto rounded-md border border-line bg-surface-0/70 p-2 font-mono text-2xs leading-relaxed">
                            {job.log.length === 0 ? <li className="text-fg-subtle">{t('activity.noLog')}</li> : null}
                            {job.log.map((line, i) => (
                                <li key={i} className={cn('break-words', line.level === 'error' ? 'text-danger-ink' : line.level === 'warn' ? 'text-warning-ink' : 'text-fg-muted')}>
                                    <span className="text-fg-subtle">{new Date(line.at).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' })} </span>
                                    {line.text}
                                </li>
                            ))}
                        </ol>
                    ) : null}
                </div>
            </div>
        </li>
    );
}

/** Slide-over panel listing background jobs. Non-modal; Esc or the close button hides it. */
export function ActivityPanel() {
    const { t } = useI18n();
    const open = useUiStore((s) => s.activityOpen);
    const setOpen = useUiStore((s) => s.setActivityOpen);
    const jobs = useJobs();
    const dismiss = useCommandMutation('jobs.dismiss');
    const headingRef = useRef<HTMLHeadingElement>(null);

    useEffect(() => {
        if (open) headingRef.current?.focus();
    }, [open]);

    if (!open) return null;
    const list = [...(jobs.data ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const active = list.filter(isActive);
    const finished = list.filter((j) => !isActive(j));

    return (
        <aside
            id="activity-panel"
            aria-labelledby="activity-heading"
            onKeyDown={(e) => {
                if (e.key === 'Escape') {
                    e.stopPropagation();
                    setOpen(false);
                }
            }}
            className="fixed top-[var(--titlebar-h)] right-0 bottom-0 z-30 flex w-[380px] max-w-[calc(100vw-var(--sidebar-w))] animate-slide-in-right flex-col border-l border-line bg-surface-1 shadow-lg"
        >
            <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
                <h2 id="activity-heading" ref={headingRef} tabIndex={-1} className="flex-1 text-base font-semibold focus-visible:outline-none">
                    {t('activity.title')}
                </h2>
                {active.length ? <Spinner size="sm" className="text-primary-ink" label={t('activity.running', { count: active.length })} /> : null}
                <IconButton icon={X} label={t('activity.close')} size="sm" onClick={() => setOpen(false)} />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-3">
                {list.length === 0 ? (
                    <EmptyState size="sm" icon={ListChecks} title={t('activity.empty')} description={t('activity.emptyHint')} />
                ) : (
                    <>
                        {active.length ? (
                            <section aria-label={t('activity.sections.active')}>
                                <h3 className="mb-2 px-1 text-2xs font-semibold tracking-wider text-fg-subtle uppercase">{t('activity.sections.active')}</h3>
                                <ul className="flex flex-col gap-2">
                                    {active.map((job) => (
                                        <JobCard key={job.id} job={job} />
                                    ))}
                                </ul>
                            </section>
                        ) : null}
                        {finished.length ? (
                            <section aria-label={t('activity.sections.finished')} className={active.length ? 'mt-4' : undefined}>
                                <div className="mb-2 flex items-center px-1">
                                    <h3 className="flex-1 text-2xs font-semibold tracking-wider text-fg-subtle uppercase">{t('activity.sections.finished')}</h3>
                                    <Button size="sm" variant="ghost" onClick={() => finished.forEach((j) => dismiss.mutate({ jobId: j.id }))}>
                                        {t('activity.clearFinished')}
                                    </Button>
                                </div>
                                <ul className="flex flex-col gap-2">
                                    {finished.map((job) => (
                                        <JobCard key={job.id} job={job} />
                                    ))}
                                </ul>
                            </section>
                        ) : null}
                    </>
                )}
            </div>
        </aside>
    );
}
