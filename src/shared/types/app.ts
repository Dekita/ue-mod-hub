/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/shared/types/app.ts
* 
* App info, logs and updater state shared by main and renderer.
* Plain serialisable data only: it crosses IPC.
* 
*/
export interface AppInfo {
    name: string;
    version: string;
    /** process.platform, e.g. "win32". */
    platform: string;
    isPackaged: boolean;
    /** OS locale, e.g. "en-GB". */
    systemLocale: string;
}

export type WindowAction = 'minimize' | 'toggleMaximize' | 'close';

/** Places the renderer may ask main to reveal in the file manager. Never a raw path. */
export type RevealTarget =
    | { kind: 'appLog' }
    | { kind: 'cache' }
    | { kind: 'game'; gameId: string }
    | { kind: 'pakMods'; gameId: string }
    | { kind: 'ue4ss'; gameId: string }
    | { kind: 'dna'; gameId: string }
    /** The folder where users add or override game configs. */
    | { kind: 'gameConfigs' };

export type LogSource = 'app' | 'ue4ss' | 'dna';

export interface LogSnapshot {
    source: LogSource;
    exists: boolean;
    /** Display path. */
    path: string | null;
    /** Tail of the file. */
    text: string;
    truncated: boolean;
}

export type UpdaterPhase = 'idle' | 'disabled' | 'checking' | 'available' | 'downloading' | 'ready' | 'upToDate' | 'error';

export interface UpdaterState {
    phase: UpdaterPhase;
    currentVersion: string;
    availableVersion: string | null;
    /** 0..1 while downloading. */
    progress: number | null;
    error: string | null;
}
