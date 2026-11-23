import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Writes `content` to `filePath` atomically: a temp file in the same folder, then rename over the
 * target. A crash mid-write leaves either the old or the new file, never a truncated one.
 * Windows can briefly lock the target (antivirus, indexer), so the rename is retried a few times.
 */
export function writeFileAtomic(filePath: string, content: string | Uint8Array): void {
    mkdirSync(dirname(filePath), { recursive: true });
    const temp = `${filePath}.${process.pid}.${Date.now().toString(36)}.tmp`;
    writeFileSync(temp, content, { mode: 0o600 });
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 5; attempt++) {
        try {
            renameSync(temp, filePath);
            return;
        } catch (error) {
            lastError = error;
            const code = (error as NodeJS.ErrnoException).code;
            if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') break;
            const until = Date.now() + 20 * (attempt + 1);
            while (Date.now() < until) {
                // short synchronous back-off; writes are rare and must complete before quit
            }
        }
    }
    rmSync(temp, { force: true });
    throw lastError;
}

export function writeJsonAtomic(filePath: string, value: unknown): void {
    writeFileAtomic(filePath, `${JSON.stringify(value, null, 4)}\n`);
}
