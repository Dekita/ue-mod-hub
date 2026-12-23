/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/data/job-finished.ts
*
* Waits for a background job to finish by watching the job list the event bridge keeps current,
* instead of asking main for the list over and over.
*
*/
import type { QueryClient } from '@tanstack/react-query';
import type { Job } from '@shared/types';
import { commandQueryOptions } from './hooks';
import { isJobActive } from './jobs';
import { queryKeys } from './keys';

/** Longer than any install should take: after this the wait gives up and the caller carries on. */
const JOB_WAIT_MS = 30 * 60_000;

/**
 * Resolves once the job has finished (whatever its outcome), was removed from the list, or the wait
 * timed out. Reads the cached `jobs.list`, which `jobs.updated` / `jobs.removed` events keep current;
 * a list that is not loaded yet, or does not know the job yet, is loaded once.
 */
export function jobFinished(queryClient: QueryClient, jobId: string, timeoutMs = JOB_WAIT_MS): Promise<void> {
    const key = queryKeys.command('jobs.list');
    return new Promise((resolve) => {
        // Not in the list before it was ever seen there: its first event is still on the way.
        let seen = false;
        const done = (): boolean => {
            const job = queryClient.getQueryData<Job[]>(key)?.find((j) => j.id === jobId);
            if (job) seen = true;
            return job ? !isJobActive(job) : seen;
        };
        if (done()) return resolve();
        const finish = () => {
            window.clearTimeout(timer);
            unsubscribe();
            resolve();
        };
        const timer = window.setTimeout(finish, timeoutMs);
        const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
            if (event.query.queryKey[1] === 'jobs.list' && done()) finish();
        });
        // One load covers a list that is empty or behind; after it, a job that is not there is gone.
        void queryClient
            .fetchQuery({ ...commandQueryOptions('jobs.list', undefined), staleTime: 0 })
            .catch(() => undefined)
            .then(() => {
                seen = true;
                if (done()) finish();
            });
    });
}
