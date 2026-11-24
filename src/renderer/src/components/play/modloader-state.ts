/** Pure mapping from one mod loader's status (+ running jobs) to what its row shows. */
import type { Job, ManagedGame, ModloaderKind, ModloaderSource, ModloaderStatus } from '@shared/types';
import type { FactPart } from '@/components/ui';
import type { TFunction } from '@/i18n';
import type { LoaderFailure } from '@/components/game/modloaders';

export type ModloaderView =
    /** Install/reinstall running. `job` is null between the command returning and the first job event. */
    | { state: 'installing'; kind: ModloaderKind; job: Job | null; reinstall: boolean }
    | {
          state: 'notInstalled';
          kind: ModloaderKind;
          required: boolean;
          /** Send the user here instead of installing directly (needs "Mod manager download"). */
          nexusLink: string | null;
          failure: LoaderFailure | null;
      }
    | {
          state: 'installed';
          kind: ModloaderKind;
          version: string | null;
          from: ModloaderSource['type'] | null;
          external: boolean;
          nexusLink: string | null;
          failure: LoaderFailure | null;
      };

const isActive = (job: Job) => job.state === 'queued' || job.state === 'running';

/**
 * Which loader a modloader job is for. Jobs started from this window are tracked by id; otherwise
 * a game with one loader owns all of them, and the job title names the loader as a last resort.
 */
export function jobLoaderKind(job: Pick<Job, 'id' | 'title' | 'modloaderKind'>, supported: readonly ModloaderKind[], tracked: Readonly<Record<string, ModloaderKind>>): ModloaderKind | null {
    if (job.modloaderKind) return job.modloaderKind;
    const known = tracked[job.id];
    if (known) return known;
    if (supported.length === 1) return supported[0] ?? null;
    if (/\bdna\b/i.test(job.title)) return 'dna';
    if (/ue4ss/i.test(job.title)) return 'ue4ss';
    return null;
}

/** Mod loader jobs of one game and loader, newest first. */
export function modloaderJobs(jobs: readonly Job[], game: Pick<ManagedGame, 'id' | 'modloaders'>, kind: ModloaderKind, tracked: Readonly<Record<string, ModloaderKind>> = {}): Job[] {
    const supported = game.modloaders.map((m) => m.kind);
    return jobs
        .filter((job) => job.kind === 'modloader' && job.gameId === game.id && jobLoaderKind(job, supported, tracked) === kind)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export interface ModloaderViewInput {
    game: Pick<ManagedGame, 'id' | 'modloaders'>;
    status: ModloaderStatus;
    jobs: readonly Job[];
    tracked?: Readonly<Record<string, ModloaderKind>>;
    /** The install command is in flight (no job id yet). */
    starting?: boolean;
    /** Job id returned by the install command, used until the job shows up in the list. */
    startedJobId?: string | null;
    /** The install command itself failed (no job was started). */
    commandError?: LoaderFailure | null;
}

export function modloaderView({ game, status, jobs, tracked = {}, starting = false, startedJobId = null, commandError = null }: ModloaderViewInput): ModloaderView {
    const { kind } = status;
    const installed = status.state === 'installed';
    const own = modloaderJobs(jobs, game, kind, tracked);
    const active = own.find(isActive);
    if (active) return { state: 'installing', kind, job: active, reinstall: installed };
    // Command sent, job not reported yet: show the starting state instead of flashing the old one.
    if (starting || (startedJobId && !own.some((job) => job.id === startedJobId))) return { state: 'installing', kind, job: null, reinstall: installed };

    const latest = own[0];
    const jobFailure = latest?.state === 'failed' && latest.error ? { code: latest.error.code, message: latest.error.message } : null;
    const failure = commandError ?? jobFailure;
    // Nexus can't be downloaded from directly: the user fetches it with "Mod manager download".
    const nexusLink = status.nexusUrl && (status.needsNexusLink || failure?.code === 'NEXUS_PREMIUM_REQUIRED') ? status.nexusUrl : null;
    if (installed) return { state: 'installed', kind, version: status.installedVersion, from: status.installedFrom, external: status.external, nexusLink, failure };
    return { state: 'notInstalled', kind, required: status.required, nexusLink, failure };
}

/** The row's facts line: "Installed · v3.0.1 · from GitHub", "Not installed · Most mods for this game need it!". */
export function modloaderFacts(view: ModloaderView, t: TFunction): FactPart[] {
    if (view.state === 'notInstalled') {
        return view.required ? [{ em: t('modloaders.notInstalled') }, t('modloaders.required')] : [t('modloaders.notInstalled'), t('modloaders.optional')];
    }
    if (view.state === 'installing') {
        const { job } = view;
        return [
            { em: view.reinstall ? t('modloaders.reinstalling') : t('modloaders.installing') },
            !job ? t('modloaders.starting') : job.state === 'queued' ? t('activity.queued') : (job.detail ?? null),
            job?.state === 'running' && job.progress !== null ? `${Math.round(job.progress * 100)}%` : null,
        ];
    }
    if (view.external) return [{ em: t('modloaders.installed') }, view.version, t('modloaders.external')];
    return [{ em: t('modloaders.installed') }, view.version ?? t('modloaders.unknownVersion'), view.from ? t(`modloaders.from.${view.from}`) : null];
}
