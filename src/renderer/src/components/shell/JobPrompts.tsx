/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/shell/JobPrompts.tsx
*
* What running jobs need to tell or ask the user, wherever they are in the app:
* - a job waiting for a choice (Job.question, e.g. a mod that would replace files another mod or a
*   mod loader installed) shows a dialog; the job goes on once a choice is made;
* - a job that finished with notices (e.g. files it skipped) shows them as a message.
*
*/
import { useEffect, useRef, useState } from 'react';
import type { Job } from '@shared/types';
import { BlockButton, Dialog, toast } from '@/components/ui';
import { PlainText } from '@/components/safe';
import { invokeCommand, isJobActive, useJobs } from '@/data';
import { errorMessage } from '@/lib/api';
import { useI18n } from '@/i18n';

export function JobPrompts() {
    const loaded = useJobs().data;
    const jobs = loaded ?? [];
    const asking = jobs.find((job) => job.question && isJobActive(job)) ?? null;
    useFinishedNotices(loaded);
    return asking ? <JobQuestionDialog key={asking.question?.id} job={asking} /> : null;
}

/** When this page began loading (ms since the epoch). */
const PAGE_STARTED = performance.timeOrigin;

/**
 * Shows each finished job's notices once. Jobs that had finished before this page began loading
 * (before the window was reloaded) are skipped when the list first loads: `jobs` is undefined until
 * then. One that finished while the page was starting (a problem found by its first requests) is shown.
 */
function useFinishedNotices(jobs: readonly Job[] | undefined) {
    const seen = useRef<Set<string> | null>(null);
    useEffect(() => {
        if (!jobs) return;
        // An unreadable time counts as "before".
        seen.current ??= new Set(jobs.filter((j) => j.finishedAt && !(Date.parse(j.finishedAt) >= PAGE_STARTED)).map((j) => j.id));
        for (const job of jobs) {
            if (!job.finishedAt || seen.current.has(job.id)) continue;
            seen.current.add(job.id);
            if (job.state === 'done' && job.notices.length > 0) {
                toast.warning(job.title, { description: job.notices.join('\n'), duration: 12_000, id: `notice-${job.id}` });
            }
        }
    }, [jobs]);
}

/** How long a sent choice keeps the buttons busy when the job never reports that it moved on. */
const ANSWER_SETTLE_MS = 3000;

function JobQuestionDialog({ job }: { job: Job }) {
    const { t } = useI18n();
    const question = job.question;
    // The choice being sent: one answer at a time. The dialog goes away when the job reports its question answered.
    const [pending, setPending] = useState<string | null>(null);
    const [failure, setFailure] = useState<unknown>(null);
    const [stopping, setStopping] = useState(false);
    const settle = useRef<number | null>(null);
    useEffect(() => () => (settle.current === null ? undefined : window.clearTimeout(settle.current)), []);
    if (!question) return null;
    // The default choice first, so it is the highlighted one.
    const choices = [...question.choices].sort((a, b) => Number(b.id === question.defaultChoice) - Number(a.id === question.defaultChoice));
    const answer = (choice: string) => {
        if (pending !== null || stopping) return;
        setPending(choice);
        setFailure(null);
        invokeCommand('jobs.answer', { jobId: job.id, questionId: question.id, choice }).then(
            () => {
                settle.current = window.setTimeout(() => setPending(null), ANSWER_SETTLE_MS);
            },
            (error: unknown) => {
                setPending(null);
                setFailure(error);
            },
        );
    };
    // The way out when the answer cannot be delivered: stopping the job closes its question.
    const stop = () => {
        setStopping(true);
        invokeCommand('jobs.cancel', { jobId: job.id })
            .catch((error: unknown) => toast.error(errorMessage(error)))
            .finally(() => setStopping(false));
    };
    return (
        <Dialog open onOpenChange={() => undefined} dismissible={false} size="md" title={<PlainText text={question.title} />} description={<PlainText text={question.body} />}>
            <div className="flex flex-col gap-4">
                {question.details.length > 0 ? (
                    <ul className="umh-inset flex max-h-48 flex-col gap-0.5 overflow-y-auto px-3 py-2 font-mono text-[0.8125rem] text-muted">
                        {question.details.map((line, i) => (
                            <li key={i} className="truncate">
                                <PlainText text={line} />
                            </li>
                        ))}
                    </ul>
                ) : null}
                <div className="flex flex-col gap-2">
                    {choices.map((choice) => (
                        <BlockButton
                            key={choice.id}
                            size="md"
                            variant={choice.id === question.defaultChoice ? 'primary' : 'default'}
                            title={choice.id === question.defaultChoice ? t('activity.recommended', { label: choice.label }) : choice.label}
                            subtitle={choice.detail}
                            loading={pending === choice.id}
                            disabled={stopping || (pending !== null && pending !== choice.id)}
                            onClick={() => answer(choice.id)}
                        />
                    ))}
                </div>
                {failure !== null ? (
                    <div role="alert" className="flex flex-col gap-2">
                        <p className="text-sm text-muted">{t('activity.answerFailed')}</p>
                        <p className="selectable text-sm break-words text-danger-ink">{errorMessage(failure)}</p>
                        <BlockButton size="md" title={t('activity.stopTask')} subtitle={t('activity.stopTaskSub')} loading={stopping} disabled={pending !== null} onClick={stop} />
                    </div>
                ) : null}
            </div>
        </Dialog>
    );
}
