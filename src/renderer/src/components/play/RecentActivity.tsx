import { CheckCircle2, CircleSlash, History, XCircle } from 'lucide-react';
import type { Job } from '@shared/types';
import { Button, Card, CardBody, CardHeader } from '@/components/ui';
import { useJobs, useUiStore } from '@/data';
import { cn } from '@/lib/cn';
import { formatRelative } from '@/lib/format';
import { useI18n } from '@/i18n';

/** Finished jobs of one game, newest first. */
export function recentJobs(jobs: readonly Job[], gameId: string, limit = 4): Job[] {
    return jobs
        .filter((job) => job.gameId === gameId && job.finishedAt !== null && (job.state === 'done' || job.state === 'failed' || job.state === 'cancelled'))
        .sort((a, b) => (b.finishedAt ?? '').localeCompare(a.finishedAt ?? ''))
        .slice(0, limit);
}

const ICON = { done: CheckCircle2, failed: XCircle, cancelled: CircleSlash } as const;
const TONE = { done: 'text-success-ink', failed: 'text-danger-ink', cancelled: 'text-fg-subtle' } as const;

/** The last few finished tasks for the active game. Renders nothing when there are none. */
export function RecentActivity({ gameId }: { gameId: string }) {
    const { t, locale } = useI18n();
    const jobs = useJobs();
    const list = recentJobs(jobs.data ?? [], gameId);
    if (!list.length) return null;

    return (
        <Card role="region" aria-labelledby="recent-activity-title">
            <CardHeader
                icon={<History className="size-4" aria-hidden />}
                title={<span id="recent-activity-title">{t('play.recent.title')}</span>}
                actions={
                    <Button size="sm" variant="ghost" onClick={() => useUiStore.getState().setActivityOpen(true)}>
                        {t('play.recent.all')}
                    </Button>
                }
            />
            <CardBody>
                <ul className="flex flex-col divide-y divide-line">
                    {list.map((job) => {
                        const state = job.state as keyof typeof ICON;
                        const Icon = ICON[state];
                        return (
                            <li key={job.id} className="flex items-start gap-2.5 py-2 first:pt-0 last:pb-0">
                                <Icon className={cn('mt-0.5 size-4 shrink-0', TONE[state])} aria-label={t(`activity.states.${state}`)} />
                                <div className="min-w-0 flex-1">
                                    <p className="truncate text-sm text-fg" title={job.title}>
                                        {job.title}
                                    </p>
                                    {job.state === 'failed' && job.error ? (
                                        <p className="truncate text-2xs text-danger-ink" title={job.error.message}>
                                            {job.error.message}
                                        </p>
                                    ) : null}
                                </div>
                                <span className="shrink-0 text-2xs text-fg-subtle tabular">{formatRelative(job.finishedAt, locale)}</span>
                            </li>
                        );
                    })}
                </ul>
            </CardBody>
        </Card>
    );
}
