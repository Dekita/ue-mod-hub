/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/base/atomic-write.ts
* 
* Writes files atomically via a temp file and rename so a crash never leaves a half-written file.
* 
* Atomic file writes, the one implementation every service uses: the content goes to a uniquely
* named temp file in the same folder, is flushed to disk (fsync), then renamed over the target. A
* crash or power cut leaves either the old file or the new one, never a truncated one.
* 
* Windows can briefly lock the target (antivirus, indexer), so the rename is retried. The async
* version waits between attempts; the sync one only retries when asked to (app quit, where
* nothing async can still run) and otherwise fails fast so callers can retry asynchronously.
* 
*/
import { randomBytes } from 'node:crypto';
import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, rmSync, writeSync } from 'node:fs';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';

export interface AtomicWriteOptions {
    /** File mode of a newly created file (e.g. 0o600 for secrets). */
    mode?: number;
}

const RETRYABLE = new Set(['EPERM', 'EBUSY', 'EACCES']);
const ASYNC_RETRIES = 5;

/** A rename failure that is worth retrying (a briefly locked target on Windows). */
/** Windows reports a file another process holds open (a running game, a virus scanner) with these. */
export function isRetryableFsError(error: unknown): boolean {
    return RETRYABLE.has((error as NodeJS.ErrnoException | null)?.code ?? '');
}

const tempPathFor = (path: string): string => `${path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;

export async function writeFileAtomic(path: string, content: string | Uint8Array, options: AtomicWriteOptions = {}): Promise<void> {
    await mkdir(dirname(path), { recursive: true });
    const temp = tempPathFor(path);
    try {
        const handle = await open(temp, 'w', options.mode);
        try {
            await handle.writeFile(content);
            await handle.sync();
        } finally {
            await handle.close();
        }
        for (let attempt = 0; ; attempt++) {
            try {
                await rename(temp, path);
                return;
            } catch (error) {
                if (attempt >= ASYNC_RETRIES || !isRetryableFsError(error)) throw error;
                await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)));
            }
        }
    } catch (error) {
        await rm(temp, { force: true }).catch(() => undefined);
        throw error;
    }
}

/**
 * Synchronous version. `retries` > 0 busy-waits between rename attempts: use it only at quit,
 * where an async retry would never run.
 */
export function writeFileAtomicSync(path: string, content: string | Uint8Array, options: AtomicWriteOptions & { retries?: number } = {}): void {
    mkdirSync(dirname(path), { recursive: true });
    const temp = tempPathFor(path);
    try {
        const fd = openSync(temp, 'w', options.mode);
        try {
            const data = typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
            let written = 0;
            while (written < data.length) written += writeSync(fd, data, written, data.length - written);
            fsyncSync(fd);
        } finally {
            closeSync(fd);
        }
        const retries = options.retries ?? 0;
        for (let attempt = 0; ; attempt++) {
            try {
                renameSync(temp, path);
                return;
            } catch (error) {
                if (attempt >= retries || !isRetryableFsError(error)) throw error;
                const until = Date.now() + 20 * (attempt + 1);
                while (Date.now() < until) {
                    // quit only: nothing else can run anyway
                }
            }
        }
    } catch (error) {
        rmSync(temp, { force: true });
        throw error;
    }
}

export const jsonText = (value: unknown, indent: number): string => `${JSON.stringify(value, null, indent)}\n`;

export function writeJsonAtomic(path: string, value: unknown, options: AtomicWriteOptions & { indent?: number } = {}): Promise<void> {
    return writeFileAtomic(path, jsonText(value, options.indent ?? 2), options);
}

export function writeJsonAtomicSync(path: string, value: unknown, options: AtomicWriteOptions & { indent?: number; retries?: number } = {}): void {
    writeFileAtomicSync(path, jsonText(value, options.indent ?? 2), options);
}
