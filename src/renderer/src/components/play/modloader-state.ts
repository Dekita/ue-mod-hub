/** Pure mapping from a game's mod loader status (+ running jobs) to what the Play panel shows. */
import type { Job, ManagedGame, ModloaderChannel } from '@shared/types';

export type ModloaderView =
    | { kind: 'hidden' }
    /** Install/reinstall running. `job` is null between the command returning and the first job event. */
    | { kind: 'installing'; job: Job | null; reinstall: boolean }
    | { kind: 'notInstalled'; required: boolean; lastError: string | null }
    | { kind: 'installed'; version: string | null; channel: ModloaderChannel | null; external: boolean; lastError: string | null };

const isActive = (job: Job) => job.state === 'queued' || job.state === 'running';

/** Mod loader jobs of one game, newest first. */
export function modloaderJobs(jobs: readonly Job[], gameId: string): Job[] {
    return jobs.filter((job) => job.kind === 'modloader' && job.gameId === gameId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export interface ModloaderViewInput {
    game: Pick<ManagedGame, 'id' | 'modloader'>;
    jobs: readonly Job[];
    /** The install command is in flight (no job id yet). */
    starting?: boolean;
    /** Job id returned by the install command, used until the job shows up in the list. */
    startedJobId?: string | null;
}

export function modloaderView({ game, jobs, starting = false, startedJobId = null }: ModloaderViewInput): ModloaderView {
    const status = game.modloader;
    if (status.state === 'unsupported') return { kind: 'hidden' };
    const installed = status.state === 'installed';
    const own = modloaderJobs(jobs, game.id);
    const active = own.find(isActive);
    if (active) return { kind: 'installing', job: active, reinstall: installed };
    // Command sent, job not reported yet: show the starting state instead of flashing the old one.
    if (starting || (startedJobId && !own.some((job) => job.id === startedJobId))) return { kind: 'installing', job: null, reinstall: installed };

    const latest = own[0];
    const lastError = latest?.state === 'failed' ? (latest.error?.message ?? null) : null;
    if (installed) return { kind: 'installed', version: status.installedVersion, channel: status.channel, external: status.external, lastError };
    return { kind: 'notInstalled', required: status.required, lastError };
}
