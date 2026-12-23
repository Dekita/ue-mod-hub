/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/logs/tail.ts
* 
* Reads the last chunk of a log file and drops the partial first line when truncated.
* 
*/
import { open } from 'node:fs/promises';

export const LOG_TAIL_BYTES = 512 * 1024;

export interface TailResult {
    exists: boolean;
    text: string;
    truncated: boolean;
}

/** Reads the last `maxBytes` of a file. When cut, the partial first line is dropped. */
export async function readTail(file: string, maxBytes = LOG_TAIL_BYTES): Promise<TailResult> {
    let handle;
    try {
        handle = await open(file, 'r');
    } catch {
        return { exists: false, text: '', truncated: false };
    }
    try {
        const { size } = await handle.stat();
        const length = Math.min(size, maxBytes);
        const start = size - length;
        const buffer = Buffer.alloc(length);
        let read = 0;
        while (read < length) {
            const { bytesRead } = await handle.read(buffer, read, length - read, start + read);
            if (bytesRead === 0) break;
            read += bytesRead;
        }
        let text = buffer.subarray(0, read).toString('utf8');
        const truncated = start > 0;
        if (truncated) {
            const newline = text.indexOf('\n');
            text = newline >= 0 ? text.slice(newline + 1) : text;
        } else {
            text = text.replace(/^\uFEFF/, '');
        }
        return { exists: true, text, truncated };
    } finally {
        await handle.close();
    }
}
