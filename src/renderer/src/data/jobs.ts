/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/data/jobs.ts
*
* Reads what a background job is working on from the job itself (Job.subject, set by main), so a
* card, row or button finds its job however the job was started and after a reload. The one place
* that says when a job counts as running and which job belongs to which mod, file or loader.
*
*/
import { useCallback } from 'react';
import { create } from 'zustand';
import type { Job, ModloaderKind } from '@shared/types';
import { useCommandQuery } from './hooks';

type Subject = Pick<Job, 'subject'>;
interface NexusFileRef {
    modId: number;
    fileId: number;
}

/** The job has not finished (main sets `state` and `finishedAt` together, so this is the only test needed). */
export const isJobActive = (job: Pick<Job, 'state'> | null | undefined): boolean => job?.state === 'running';

/** The Nexus files a job installs for a game: its own file or, with `lists`, those of a collection being applied. */
function nexusFilesOf(job: Subject, gameId: string, lists: boolean): readonly NexusFileRef[] {
    const subject = job.subject;
    if (!subject || subject.gameId !== gameId) return [];
    if (subject.kind === 'nexusFile') return [subject];
    return lists && subject.kind === 'modList' ? subject.files : [];
}

/** The job installs exactly this Nexus file. With `lists`, a collection being applied counts for every file it installs. */
export function jobInstallsNexusFile(job: Subject, gameId: string, modId: number, fileId: number, lists = false): boolean {
    return nexusFilesOf(job, gameId, lists).some((file) => file.modId === modId && file.fileId === fileId);
}

/**
 * The job installs a file of this Nexus mod page, whichever file. Only for what stands for the
 * whole page (a card in the browse lists); one file, or one installed mod, asks for its own.
 */
export function jobInstallsNexusMod(job: Subject, gameId: string, modId: number, lists = false): boolean {
    return nexusFilesOf(job, gameId, lists).some((file) => file.modId === modId);
}

/** The loader a mod loader job installs, or null for any other job. */
export const jobLoaderKind = (job: Subject): ModloaderKind | null => (job.subject?.kind === 'modloader' ? job.subject.loader : null);

/** The key of the installed mod a job works on (a repair, a local install), or null for any other job. */
export const jobModKey = (job: Subject, gameId: string): string | null => (job.subject?.kind === 'mod' && job.subject.gameId === gameId ? job.subject.modKey : null);

/** The job to show for one Nexus file: the running one, a collection being applied included, else the newest finished install of that file. */
export function nexusFileJob(jobs: readonly Job[], gameId: string, modId: number, fileId: number): Job | null {
    const active = jobs.find((job) => isJobActive(job) && jobInstallsNexusFile(job, gameId, modId, fileId, true));
    if (active) return active;
    return jobs.filter((job) => jobInstallsNexusFile(job, gameId, modId, fileId)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
}

/** The running job that installs a file of this Nexus mod page (a collection being applied included), or null. */
export function nexusModJob(jobs: readonly Job[], gameId: string, modId: number): Job | null {
    return jobs.find((job) => isJobActive(job) && jobInstallsNexusMod(job, gameId, modId, true)) ?? null;
}

/** The running job on one installed mod's key (a repair, a local install), or null. */
export function modJob(jobs: readonly Job[], gameId: string, modKey: string): Job | null {
    return jobs.find((job) => isJobActive(job) && jobModKey(job, gameId) === modKey) ?? null;
}

/** The job publishing one saved collection to Nexus Mods (by its name, any case): `active` only the running one, else the newest. */
export function collectionJob(jobs: readonly Job[], gameId: string, name: string, active = true): Job | null {
    const wanted = name.trim().toLowerCase();
    const mine = jobs.filter((job) => job.subject?.kind === 'collection' && job.subject.gameId === gameId && job.subject.name.trim().toLowerCase() === wanted && (!active || isJobActive(job)));
    return mine.sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
}

/** What says which installed mod a job belongs to. */
export interface InstalledRef {
    key: string;
    nexus: { modId: number; fileId: number } | null;
}

/**
 * The running job of each installed mod of a game, by mod key. A job on a mod's key (a repair, a
 * local install) is that mod's. A Nexus install names a file, not the key it will install under,
 * so it goes to the one mod it concerns: the mod that has this file (a reinstall), else the mod it
 * updates (`updates`, from an update check), else the page's main file (`nexus:<modId>`). It never
 * goes to every installed file of the page.
 */
export function installedModJobs(
    jobs: readonly Job[],
    gameId: string,
    mods: readonly InstalledRef[],
    updates?: ReadonlyMap<string, { latestFileId: number }>,
): Map<string, Job> {
    const result = new Map<string, Job>();
    const claim = (key: string, job: Job) => (result.has(key) ? undefined : result.set(key, job));
    let byPage: Map<number, InstalledRef[]> | null = null;
    const ofPage = (modId: number): InstalledRef[] => {
        if (!byPage) {
            byPage = new Map();
            for (const mod of mods) if (mod.nexus) byPage.set(mod.nexus.modId, [...(byPage.get(mod.nexus.modId) ?? []), mod]);
        }
        return byPage.get(modId) ?? [];
    };
    for (const job of jobs) {
        if (!isJobActive(job)) continue;
        const key = jobModKey(job, gameId);
        if (key !== null) {
            claim(key, job);
            continue;
        }
        for (const file of nexusFilesOf(job, gameId, true)) {
            const page = ofPage(file.modId);
            const owner =
                page.find((mod) => mod.nexus?.fileId === file.fileId) ??
                page.find((mod) => updates?.get(mod.key)?.latestFileId === file.fileId) ??
                page.find((mod) => mod.key === `nexus:${file.modId}`);
            if (owner) claim(owner.key, job);
        }
    }
    return result;
}

// ───────────────────────────── hooks ─────────────────────────────

/** The job of one Nexus file (see `nexusFileJob`); null without a game or a file. */
export function useNexusFileJob(gameId: string | null | undefined, modId: number, fileId: number | null): Job | null {
    const select = useCallback((jobs: Job[]) => (gameId && fileId !== null ? nexusFileJob(jobs, gameId, modId, fileId) : null), [gameId, modId, fileId]);
    return useCommandQuery('jobs.list', undefined, { select }).data ?? null;
}

/** The running install of any file of a Nexus mod page (see `nexusModJob`). */
export function useNexusModJob(gameId: string | null | undefined, modId: number): Job | null {
    const select = useCallback((jobs: Job[]) => (gameId ? nexusModJob(jobs, gameId, modId) : null), [gameId, modId]);
    return useCommandQuery('jobs.list', undefined, { select }).data ?? null;
}

/** The running job on one installed mod's key (see `modJob`). */
export function useModJob(gameId: string | null | undefined, modKey: string): Job | null {
    const select = useCallback((jobs: Job[]) => (gameId ? modJob(jobs, gameId, modKey) : null), [gameId, modKey]);
    return useCommandQuery('jobs.list', undefined, { select }).data ?? null;
}

const NO_JOBS: Job[] = [];

/** The running jobs that work on something of this game. */
export function useGameJobs(gameId: string): Job[] {
    const select = useCallback((jobs: Job[]) => jobs.filter((job) => isJobActive(job) && job.subject?.gameId === gameId), [gameId]);
    return useCommandQuery('jobs.list', undefined, { select }).data ?? NO_JOBS;
}

// ───────────────────────────── starting installs ─────────────────────────────

/**
 * Nexus files whose install was asked for but whose job is not in the list yet (the questions
 * before it, the call itself, the job's first event). Every button of the file reads it, so a
 * second press, on the same button or another, cannot start the file again.
 */
export const useStartingInstalls = create<{
    keys: Record<string, true>;
    /** Marks the file as starting; false when it already is. */
    begin: (key: string) => boolean;
    end: (key: string) => void;
}>((set, get) => ({
    keys: {},
    begin: (key) => {
        if (get().keys[key]) return false;
        set((s) => ({ keys: { ...s.keys, [key]: true } }));
        return true;
    },
    end: (key) =>
        set((s) => {
            if (!s.keys[key]) return s;
            const { [key]: _gone, ...keys } = s.keys;
            return { keys };
        }),
}));

export const installKey = (gameId: string, modId: number, fileId: number): string => `${gameId}:${modId}:${fileId}`;
