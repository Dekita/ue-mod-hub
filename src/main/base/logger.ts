import { createWriteStream, mkdirSync } from 'node:fs';
import type { WriteStream } from 'node:fs';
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

class FileLogger implements Logger {
    constructor(
        private readonly sink: { stream: WriteStream | null },
        private readonly scope: string,
        private readonly echo: boolean,
    ) {}

    private write(level: Level, message: string, meta?: unknown): void {
        const line = redact(`${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} [${this.scope}] ${message}${format(meta)}`);
        this.sink.stream?.write(`${line}\n`);
        if (this.echo) (level === 'error' ? console.error : level === 'warn' ? console.warn : console.log)(line);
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
        return new FileLogger(this.sink, scope, this.echo);
    }
}

/** Creates the app logger. The log file is truncated on each launch. */
export function createLogger(logFile: string, options: { echo: boolean }): Logger {
    const sink: { stream: WriteStream | null } = { stream: null };
    try {
        mkdirSync(dirname(logFile), { recursive: true });
        sink.stream = createWriteStream(logFile, { flags: 'w', encoding: 'utf8' });
        sink.stream.on('error', () => {
            sink.stream = null;
        });
    } catch {
        sink.stream = null;
    }
    return new FileLogger(sink, 'app', options.echo);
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
