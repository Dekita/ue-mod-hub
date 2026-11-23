/**
 * Remembers which background job installs which Nexus file, so buttons can show "Installing 42%"
 * for as long as the job runs (also after the dialog that started it was closed and reopened).
 */
import { useCallback } from 'react';
import { create } from 'zustand';
import type { Job } from '@shared/types';
import { toast } from '@/components/ui';
import { useCommandMutation, useCommandQuery, useUiStore } from '@/data';
import type { CommandMutationOptions } from '@/data';
import { useT } from '@/i18n';

interface TrackerState {
    /** installKey → jobId */
    jobs: Record<string, string>;
    track: (key: string, jobId: string) => void;
}

export const useInstallTracker = create<TrackerState>((set) => ({
    jobs: {},
    track: (key, jobId) => set((s) => ({ jobs: { ...s.jobs, [key]: jobId } })),
}));

export const installKey = (gameId: string, modId: number, fileId: number) => `${gameId}|${modId}|${fileId}`;

export const isJobActive = (job: Pick<Job, 'state'> | null | undefined) => job?.state === 'running' || job?.state === 'queued';

/** The newest tracked job for one file (or, with fileId null, any file of the mod). */
export function useTrackedJob(gameId: string | null | undefined, modId: number, fileId: number | null): Job | null {
    const ids = useInstallTracker(
        useCallback(
            (s: TrackerState) => {
                if (!gameId) return '';
                if (fileId !== null) return s.jobs[installKey(gameId, modId, fileId)] ?? '';
                const prefix = `${gameId}|${modId}|`;
                return Object.entries(s.jobs)
                    .filter(([key]) => key.startsWith(prefix))
                    .map(([, id]) => id)
                    .join(',');
            },
            [gameId, modId, fileId],
        ),
    );
    const select = useCallback(
        (jobs: Job[]) => {
            if (!ids) return null;
            const wanted = new Set(ids.split(','));
            const matching = jobs.filter((j) => wanted.has(j.id));
            return matching.find(isJobActive) ?? matching.sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
        },
        [ids],
    );
    return useCommandQuery('jobs.list', undefined, { select }).data ?? null;
}

/** `mods.installNexus` that tracks the job and (unless `quiet`) points the user to Activity. */
export function useInstallNexus(options: CommandMutationOptions<'mods.installNexus'> & { quiet?: boolean } = {}) {
    const t = useT();
    const track = useInstallTracker((s) => s.track);
    const { onSuccess, quiet, ...rest } = options;
    return useCommandMutation('mods.installNexus', {
        ...rest,
        onSuccess: (ref, args) => {
            track(installKey(args.gameId, args.modId, args.fileId), ref.jobId);
            if (!quiet)
                toast.info(t('mods.install.started'), {
                id: `install-${ref.jobId}`,
                action: { label: t('activity.open'), onClick: () => useUiStore.getState().setActivityOpen(true) },
            });
            onSuccess?.(ref, args);
        },
    });
}
