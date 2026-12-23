/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/shell/quit.ts
*
* Decides whether the app may quit: with jobs running the user is asked first, and on "quit" the
* jobs are aborted and given a moment to unwind before the app goes. The update installer goes
* through the same question, and a Windows shutdown or log-off (which nobody can be asked about)
* aborts the jobs and saves at once. What writes into a game folder without being a job (turning
* a mod off, uninstalling one) is short and is waited for rather than asked about. Electron-free.
*
*/
import type { Job } from '@shared/types';
import type { GameLockWatch, Logger } from '../core';
import type { JobsHost } from '../base/jobs';
import { realTimers } from '../base/timers';
import type { Timers } from '../base/timers';

/** How long running jobs get to roll back after being aborted for a quit. */
export const QUIT_GRACE_MS = 5_000;
/** How much longer the jobs still unwinding after that get: they are putting files back. */
export const QUIT_UNWIND_MS = 25_000;
/** How long game-folder writes that are not jobs get to finish. */
export const QUIT_LOCKS_MS = 10_000;
/** How long after the go-ahead the app is expected to be gone. Still running then, the quit did not happen. */
export const QUIT_EXPECTED_MS = 10_000;

export interface QuitGuardDeps {
    jobs: Pick<JobsHost, 'list' | 'shutdown' | 'resume'>;
    /** The game locks: writes into a game folder that are not jobs. */
    locks?: GameLockWatch;
    /** Asks the user what to do about the running jobs. */
    confirm: (running: Job[]) => Promise<'wait' | 'quit'>;
    /** Quits for real; called once the jobs have been dealt with. */
    quit: () => void;
    /** Saves the app's state now, synchronously (settings, window bounds). */
    save: () => void;
    logger: Logger;
    graceMs?: number;
    unwindMs?: number;
    locksMs?: number;
    expectedMs?: number;
    timers?: Timers;
}

export interface QuitGuard {
    /**
     * True when the app may quit (or close its window) right now. False when jobs are running or a
     * game folder is being written to: the caller must cancel this quit; the guard asks the user
     * (about jobs), waits (for the rest) and calls `quit` itself if they agree.
     */
    request(): boolean;
    /**
     * For something that ends the app by itself (the update installer): deals with the running jobs
     * the way a quit does. Resolves true once they are shut down and the state is saved, so the
     * caller may go ahead; false when the user chose to keep the jobs running.
     */
    settle(): Promise<boolean>;
    /**
     * The exit that was let through did not happen (the installer could not be started): the app
     * is guarded again and jobs may start again. Without this the same happens by itself once the
     * app is still running `expectedMs` after the go-ahead.
     */
    release(): void;
    /**
     * The system is ending the session (Windows shutdown, restart or log-off): there is nobody to
     * ask and no time to wait. Aborts the jobs and saves the state before returning; the jobs get
     * whatever time the system leaves them to unwind.
     */
    endSession(): void;
}

export function quitMessage(running: readonly Job[]): { message: string; detail: string } {
    const titles = running.slice(0, 5).map((job) => `• ${job.title}`);
    if (running.length > titles.length) titles.push(`• and ${running.length - titles.length} more`);
    return {
        message: running.length === 1 ? 'A task is still running' : `${running.length} tasks are still running`,
        detail: `${titles.join('\n')}\n\nQuitting now cancels ${running.length === 1 ? 'it' : 'them'}. Files already moved are put back.`,
    };
}

export function createQuitGuard(deps: QuitGuardDeps): QuitGuard {
    const timers = deps.timers ?? realTimers;
    /** The quit has been agreed to and prepared for. Only as long as that quit can still be on its way (see `clear`). */
    let cleared = false;
    let expiry: unknown = null;
    /** The question that is open, shared by everyone who asks while it is. */
    let asking: Promise<boolean> | null = null;
    const running = (): Job[] => deps.jobs.list().filter((job) => job.state === 'running');
    const writing = (): boolean => (deps.locks?.held().length ?? 0) > 0;

    const save = (): void => {
        try {
            deps.save();
        } catch (error) {
            deps.logger.error('could not save the state before quitting', error);
        }
    };

    const release = (): void => {
        if (expiry !== null) timers.clearTimeout(expiry);
        expiry = null;
        cleared = false;
        deps.jobs.resume();
    };

    /**
     * Lets the quit that follows through. An exit takes a moment at most, so an app still running
     * after `expectedMs` did not quit (the installer never took over, something refused the close):
     * the go-ahead ends there, or every later close would cut off whatever runs by then, unasked.
     */
    const clear = (): void => {
        cleared = true;
        if (expiry !== null) timers.clearTimeout(expiry);
        expiry = timers.setTimeout(() => {
            expiry = null;
            deps.logger.warn('the app is still running after a quit was let through; guarding it again');
            release();
        }, deps.expectedMs ?? QUIT_EXPECTED_MS);
    };

    /** Waits, for a while, for what writes into a game folder without being a job. */
    const waitForLocks = async (): Promise<void> => {
        const locks = deps.locks;
        if (!locks || locks.held().length === 0) return;
        let timer: unknown = null;
        const timeout = new Promise<void>((resolve) => {
            timer = timers.setTimeout(resolve, deps.locksMs ?? QUIT_LOCKS_MS);
        });
        await Promise.race([locks.idle(), timeout]);
        if (timer !== null) timers.clearTimeout(timer);
        const held = locks.held();
        if (held.length > 0) deps.logger.warn(`quitting while ${held.length} game folder(s) are still being written to`);
    };

    const ask = async (): Promise<boolean> => {
        const jobs = running();
        // They may have finished between the request and now.
        const choice = jobs.length === 0 ? 'quit' : await deps.confirm(jobs);
        if (choice === 'wait') return false;
        try {
            // From here no new job starts (see JobsService.shutdown) until `release`.
            let left = await deps.jobs.shutdown(deps.graceMs ?? QUIT_GRACE_MS);
            if (left > 0) {
                // Aborted and still going: they are rolling back. Cutting that off leaves a game folder half put back.
                deps.logger.info(`waiting for ${left} job(s) that are still putting files back`);
                left = await deps.jobs.shutdown(deps.unwindMs ?? QUIT_UNWIND_MS);
            }
            if (left > 0) deps.logger.warn(`quitting with ${left} job(s) that did not stop in time`);
            await waitForLocks();
        } catch (error) {
            deps.jobs.resume();
            throw error;
        }
        save();
        clear();
        return true;
    };

    const settle = (): Promise<boolean> => {
        if (cleared) return Promise.resolve(true);
        asking ??= ask().finally(() => {
            asking = null;
        });
        return asking;
    };

    return {
        request(): boolean {
            if (cleared || (running().length === 0 && !writing())) return true;
            // While a question is open, whoever opened it acts on the answer.
            if (!asking) {
                settle().then(
                    (agreed) => {
                        if (agreed) deps.quit();
                    },
                    (error: unknown) => deps.logger.error('could not ask about the running jobs', error),
                );
            }
            return false;
        },
        settle,
        release,
        endSession(): void {
            clear();
            // The abort itself happens before shutdown() first waits, so it is done when this returns.
            deps.jobs.shutdown(deps.graceMs ?? QUIT_GRACE_MS).catch((error: unknown) => deps.logger.error('could not stop the running jobs', error));
            save();
        },
    };
}
