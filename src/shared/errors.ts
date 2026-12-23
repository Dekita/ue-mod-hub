/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/shared/errors.ts
* 
* Defines the error codes that can cross IPC between the main process and the renderer.
* 
*/
/** Error codes that can cross IPC. Keep messages user-presentable. */
export type ErrorCode =
    | 'INVALID_ARGS'
    | 'NOT_FOUND'
    | 'FORBIDDEN'
    | 'GAME_NOT_FOUND'
    | 'GAME_INVALID'
    | 'MOD_NOT_FOUND'
    | 'ALREADY_INSTALLED'
    | 'ARCHIVE_INVALID'
    | 'ARCHIVE_UNSAFE'
    | 'ARCHIVE_MISSING'
    | 'FILE_CONFLICT'
    | 'NEXUS_NO_KEY'
    | 'NEXUS_KEY_INVALID'
    | 'NEXUS_PREMIUM_REQUIRED'
    | 'NEXUS_RATE_LIMITED'
    /** A browse page's cursor was refused (the list changed): start it again from the first page. */
    | 'NEXUS_CURSOR_EXPIRED'
    | 'NEXUS_ERROR'
    | 'NETWORK'
    | 'CANCELLED'
    | 'BUSY'
    | 'UNSUPPORTED'
    | 'IO'
    | 'INTERNAL';

export interface SerializedError {
    code: ErrorCode;
    message: string;
}

export class AppError extends Error {
    readonly code: ErrorCode;
    constructor(code: ErrorCode, message: string, options?: { cause?: unknown }) {
        super(message, options);
        this.name = 'AppError';
        this.code = code;
    }
    static from(error: unknown): AppError {
        if (error instanceof AppError) return error;
        if (error instanceof Error) return new AppError('INTERNAL', error.message, { cause: error });
        return new AppError('INTERNAL', String(error));
    }
    toJSON(): SerializedError {
        return { code: this.code, message: this.message };
    }
}

/** Wire format for every command response. */
export type IpcResponse<T> = { ok: true; value: T } | { ok: false; error: SerializedError };
