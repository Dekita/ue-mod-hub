/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/base/timers.ts
* 
* Defines injectable timers so tests can use fake clocks, with real ones that never keep the app
* alive.
* 
*/
/** Injectable timers (tests drive them with fake clocks). Real ones are unref'd so they never keep the app alive. */
export interface Timers {
    setTimeout(fn: () => void, ms: number): unknown;
    clearTimeout(handle: unknown): void;
    setInterval(fn: () => void, ms: number): unknown;
    clearInterval(handle: unknown): void;
}

export const realTimers: Timers = {
    setTimeout: (fn, ms) => {
        const handle = setTimeout(fn, ms);
        handle.unref?.();
        return handle;
    },
    clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
    setInterval: (fn, ms) => {
        const handle = setInterval(fn, ms);
        handle.unref?.();
        return handle;
    },
    clearInterval: (handle) => clearInterval(handle as NodeJS.Timeout),
};
