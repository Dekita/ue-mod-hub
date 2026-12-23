/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/preload/index.ts
* 
* Exposes the typed IPC invoke and event API to the renderer through the context bridge.
* 
*/
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { EVENT_NAMES, IPC_EVENT_CHANNEL, IPC_INVOKE_CHANNEL } from '@shared/channels';
import type { PreloadApi } from '@shared/contract';
import type { IpcResponse } from '@shared/errors';

const events = new Set<string>(EVENT_NAMES);
const listeners = new Map<string, Set<(payload: unknown) => void>>();

ipcRenderer.on(IPC_EVENT_CHANNEL, (_event, name: string, payload: unknown) => {
    const set = listeners.get(name);
    if (!set) return;
    for (const listener of [...set]) {
        try {
            listener(payload);
        } catch (error) {
            console.error(`event listener for ${name} threw`, error);
        }
    }
});

const api: PreloadApi = {
    async invoke(command: string, args?: unknown) {
        // main validates the command name and its arguments against the contract
        try {
            return (await ipcRenderer.invoke(IPC_INVOKE_CHANNEL, command, args)) as IpcResponse<unknown>;
        } catch (error) {
            // transport failure (handler crashed outside the router, window closing…)
            const message = error instanceof Error ? error.message : String(error);
            return { ok: false, error: { code: 'INTERNAL', message } } satisfies IpcResponse<unknown>;
        }
    },
    on(event: string, listener: (payload: never) => void) {
        if (!events.has(event)) throw new Error(`Unknown event: ${event}`);
        let set = listeners.get(event);
        if (!set) listeners.set(event, (set = new Set()));
        const wrapped = listener as (payload: unknown) => void;
        set.add(wrapped);
        return () => {
            set.delete(wrapped);
        };
    },
    pathForFile(file: unknown) {
        return webUtils.getPathForFile(file as File);
    },
} as PreloadApi;

contextBridge.exposeInMainWorld('api', api);
