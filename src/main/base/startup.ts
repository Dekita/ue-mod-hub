/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/base/startup.ts
*
* Runs the app's start-up and, when it fails, tells the user and stops the process, so a failed
* start never leaves a windowless process holding the single-instance lock. Electron-free.
*
*/

export interface StartupFailureDeps {
    /** Writes the failure to the log, when a logger exists by then. */
    log: (error: unknown) => void;
    /** Blocking error box (Electron `dialog.showErrorBox`). */
    showError: (title: string, message: string) => void;
    /** Ends the process, which also releases the single-instance lock. */
    exit: (code: number) => void;
    appName: string;
    /** Shown so the user knows where to look. */
    logFile: string | null;
}

export function startupFailureMessage(error: unknown, logFile: string | null): string {
    const reason = error instanceof Error ? error.message : String(error);
    return `${reason}${logFile ? `\n\nDetails are in the log file:\n${logFile}` : ''}`;
}

/**
 * Runs `start`; a throw or rejection is logged, shown and ends the process. Every step of the
 * failure path is guarded, so `exit` is always reached.
 */
export async function runStartup(start: () => void | Promise<void>, deps: () => StartupFailureDeps): Promise<void> {
    try {
        await start();
    } catch (error) {
        const d = deps();
        try {
            d.log(error);
        } catch {
            // the log itself may be what failed
        }
        try {
            d.showError(`${d.appName} could not start`, startupFailureMessage(error, d.logFile));
        } catch {
            // no display: still exit
        }
        d.exit(1);
    }
}
