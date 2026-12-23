/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/lib/api.ts
* 
* Renderer-side wrapper that calls main-process commands over the preload bridge and surfaces typed
* errors.
* 
*/
import type { AppEvents, CommandArgs, CommandName, CommandResult, EventName } from '@shared/contract';
import type { ErrorCode } from '@shared/errors';

/** Error thrown by `call` when a command fails in the main process. */
export interface ApiError extends Error {
    code: ErrorCode;
}

export function isApiError(error: unknown): error is ApiError {
    return error instanceof Error && typeof (error as { code?: unknown }).code === 'string';
}

/** User-presentable message for any thrown value. */
export function errorMessage(error: unknown): string {
    if (error instanceof Error) return error.message;
    return String(error);
}

/** Calls a main-process command. The only way the renderer talks to main. */
export function call<K extends CommandName>(
    command: K,
    ...args: CommandArgs<K> extends void ? [] : [CommandArgs<K>]
): Promise<CommandResult<K>> {
    return window.api.invoke(command, ...args).then((response) => {
        if (response.ok) return response.value;
        const error = new Error(response.error.message) as ApiError;
        error.name = 'ApiError';
        error.code = response.error.code;
        throw error;
    });
}

/** Subscribes to a main-process event; returns the unsubscribe function. */
export function on<E extends EventName>(event: E, listener: (payload: AppEvents[E]) => void): () => void {
    return window.api.on(event, listener);
}
