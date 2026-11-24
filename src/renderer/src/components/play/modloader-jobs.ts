/**
 * Remembers which loader each mod loader job installs (jobs only carry a title), so a row on Play,
 * in Settings or after an nxm prompt shows the progress of its own loader.
 */
import { create } from 'zustand';
import type { ModloaderKind } from '@shared/types';

interface LoaderJobsState {
    /** jobId → loader */
    jobs: Record<string, ModloaderKind>;
    track: (jobId: string, kind: ModloaderKind) => void;
}

export const useLoaderJobs = create<LoaderJobsState>((set) => ({
    jobs: {},
    track: (jobId, kind) => set((s) => ({ jobs: { ...s.jobs, [jobId]: kind } })),
}));
