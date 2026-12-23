/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/shared/types/jobs.ts
* 
* Background jobs and their progress.
* Plain serialisable data only: it crosses IPC.
* 
*/
import type { ModloaderKind } from './games';

export type JobKind = 'download' | 'install' | 'modloader' | 'modlist' | 'repair' | 'publish';
/** A job runs from the moment it exists: there is no waiting state. */
export type JobState = 'running' | 'done' | 'failed' | 'cancelled';

/**
 * What a job is working on, so a screen can find "the job of this mod" or "of this loader" without
 * keeping its own list of the jobs it started. Null for jobs about nothing in particular (a notice).
 */
export type JobSubject =
    /** Installing one file of a Nexus mod. */
    | { kind: 'nexusFile'; gameId: string; modId: number; fileId: number }
    /** Working on one installed (or about to be installed) mod, by its key: a local install, a repair. */
    | { kind: 'mod'; gameId: string; modKey: string }
    /** Installing a mod loader, or one of its parts. */
    | { kind: 'modloader'; gameId: string; loader: ModloaderKind; part: string | null }
    /** Applying a collection: the Nexus files it installs or updates. */
    | { kind: 'modList'; gameId: string; files: { modId: number; fileId: number }[] }
    /** Publishing one saved collection to Nexus Mods, by its name. */
    | { kind: 'collection'; gameId: string; name: string };

export interface JobLogLine {
    at: string;
    level: 'info' | 'warn' | 'error';
    text: string;
}

export interface Job {
    id: string;
    kind: JobKind;
    /** What the job is working on, when that is one thing a screen shows (see JobSubject). */
    subject?: JobSubject | null;
    title: string;
    gameId: string | null;
    state: JobState;
    /** 0..1, or null when indeterminate. */
    progress: number | null;
    /** Short current step, e.g. "Downloading 12.3 / 40 MB". */
    detail: string | null;
    cancellable: boolean;
    error: { code: string; message: string } | null;
    /** Most recent lines, capped. */
    log: JobLogLine[];
    /** What the user should know once it has finished (also in the log), e.g. files it left alone. Shown as a message. */
    notices: string[];
    /** Set while the job waits for the user to choose (shown as a dialog); null otherwise. */
    question: JobQuestion | null;
    createdAt: string;
    finishedAt: string | null;
}

/** A choice a running job needs from the user before it goes on. */
export interface JobQuestion {
    id: string;
    title: string;
    body: string;
    /** Lines listed under the body (e.g. the files involved). */
    details: string[];
    choices: { id: string; label: string; detail?: string }[];
    /** The choice picked unless the user picks another (shown first and highlighted). */
    defaultChoice: string;
}

export interface JobRef {
    jobId: string;
}
