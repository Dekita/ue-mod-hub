/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/base/logger.ts
* 
* Application logger that writes leveled messages and redacts secret query parameters.
* 
*/
import { closeSync, mkdirSync, openSync, renameSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { inspect } from 'node:util';
import type { Logger } from '../core';

type Level = 'debug' | 'info' | 'warn' | 'error';

/** Query-string values that must never reach the log (nxm keys, CDN tokens, api keys). */
const SECRET_PARAM = /([?&](?:key|apikey|api_key|token|md5|expires|user_id|signature)=)[^&\s"']+/gi;

export function redact(text: string): string {
    return text.replace(SECRET_PARAM, '$1***');
}

function format(meta: unknown): string {
    if (meta === undefined) return '';
    if (meta instanceof Error) return ` ${meta.stack ?? meta.message}`;
    if (typeof meta === 'string') return ` ${meta}`;
    return ` ${inspect(meta, { depth: 4, breakLength: 160 })}`;
}

/** Where log lines go: a file descriptor written synchronously (a crash never loses buffered lines). */
interface Sink {
    write(line: string): void;
    close(): void;
}

/** Size after which app.log is moved to app.log.1 and started again (once per size step, within a session). */
const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;

class FileSink implements Sink {
    private fd: number | null = null;
    private bytes = 0;

    constructor(
        private readonly file: string,
        private readonly maxBytes: number,
    ) {
        try {
            mkdirSync(dirname(file), { recursive: true });
            // The last run's log is what explains a crash: keep it (one run back) rather than truncating it.
            this.startAfterMoving(`${file}.previous`);
        } catch {
            this.fd = null;
        }
    }

    write(line: string): void {
        if (this.fd === null) return;
        const data = Buffer.from(line, 'utf8');
        try {
            if (this.bytes + data.length > this.maxBytes) this.rotate();
            if (this.fd === null) return;
            writeSync(this.fd, data);
            this.bytes += data.length;
        } catch {
            // a full disk or a removed folder must never break the app
        }
    }

    close(): void {
        if (this.fd === null) return;
        try {
            closeSync(this.fd);
        } catch {
            // already closed
        }
        this.fd = null;
    }

    private rotate(): void {
        if (this.fd === null) return;
        closeSync(this.fd);
        this.fd = null;
        this.startAfterMoving(`${this.file}.1`);
    }

    /**
     * Moves the log to `aside` and starts an empty one. When it cannot be moved (the copy it would
     * replace is open in an editor, a virus scanner holds the file), the log is kept and written on
     * to instead: one that grows past its cap is better than one that is lost. The move is tried
     * again once another `maxBytes` have been written.
     */
    private startAfterMoving(aside: string): void {
        let keep = false;
        try {
            renameSync(this.file, aside);
        } catch (error) {
            // no log yet (first run): nothing to keep
            keep = (error as NodeJS.ErrnoException).code !== 'ENOENT';
        }
        this.fd = openSync(this.file, keep ? 'a' : 'w');
        this.bytes = 0;
    }
}

class FileLogger implements Logger {
    constructor(
        private readonly sink: Sink,
        private readonly scope: string,
        private readonly options: { echo: boolean; debug: boolean },
    ) {}

    private write(level: Level, message: string, meta?: unknown): void {
        if (level === 'debug' && !this.options.debug) return;
        const line = redact(`${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} [${this.scope}] ${message}${format(meta)}`);
        this.sink.write(`${line}
`);
        if (this.options.echo) (level === 'error' ? console.error : level === 'warn' ? console.warn : console.log)(line);
    }

    debug(message: string, meta?: unknown): void {
        this.write('debug', message, meta);
    }
    info(message: string, meta?: unknown): void {
        this.write('info', message, meta);
    }
    warn(message: string, meta?: unknown): void {
        this.write('warn', message, meta);
    }
    error(message: string, meta?: unknown): void {
        this.write('error', message, meta);
    }
    child(scope: string): Logger {
        return new FileLogger(this.sink, scope, this.options);
    }
    close(): void {
        this.sink.close();
    }
}

export interface LoggerOptions {
    /** Also print to the console (dev). */
    echo: boolean;
    /** Write debug lines (dev builds); packaged builds skip them. Default true. */
    debug?: boolean;
    /** Rotate app.log to app.log.1 past this size. Default 10 MB. */
    maxBytes?: number;
}

/**
 * Creates the app logger. Each launch starts a new log file and keeps the one before it as
 * `<logFile>.previous`; within a run the file is rotated when it grows past `maxBytes`.
 * `close()` releases the file (nothing is written after it); the app itself never needs to.
 */
export function createLogger(logFile: string, options: LoggerOptions): Logger & { close(): void } {
    const sink = new FileSink(logFile, options.maxBytes ?? DEFAULT_MAX_BYTES);
    return new FileLogger(sink, 'app', { echo: options.echo, debug: options.debug ?? true });
}

/** Logger for tests and tools. */
export const nullLogger: Logger = {
    debug() {},
    info() {},
    warn() {},
    error() {},
    child() {
        return nullLogger;
    },
};
