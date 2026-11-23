import { createReadStream } from 'node:fs';
import { AppError } from '@shared/errors';

/** Asset whose presence in a .pak/.utoc marks a Blueprint logic mod (loaded from Paks/LogicMods). */
export const LOGIC_MOD_MARKER = 'ModActor.uasset';

/**
 * True when the file contains any of `needles` (byte-exact). Streams the file in chunks and keeps
 * a short overlap so matches across chunk boundaries are found; never buffers the whole file.
 */
export async function fileContains(filePath: string, needles: readonly Buffer[], signal?: AbortSignal): Promise<boolean> {
    const overlap = Math.max(0, ...needles.map((n) => n.length - 1));
    let tail = Buffer.alloc(0);
    const stream = createReadStream(filePath, { highWaterMark: 1 << 20 });
    try {
        for await (const chunk of stream as AsyncIterable<Buffer>) {
            if (signal?.aborted) throw new AppError('CANCELLED', 'Cancelled');
            const window = tail.length > 0 ? Buffer.concat([tail, chunk]) : chunk;
            if (needles.some((needle) => window.indexOf(needle) !== -1)) return true;
            tail = overlap > 0 ? Buffer.from(window.subarray(Math.max(0, window.length - overlap))) : Buffer.alloc(0);
        }
        return false;
    } finally {
        stream.destroy();
    }
}

const MARKER_NEEDLES = [Buffer.from(LOGIC_MOD_MARKER, 'latin1'), Buffer.from(LOGIC_MOD_MARKER.toLowerCase(), 'latin1')];

/** Checks the .pak/.utoc files (absolute paths) for the logic-mod marker. */
export async function hasLogicModMarker(files: readonly string[], signal?: AbortSignal): Promise<boolean> {
    for (const file of files) {
        if (!/\.(pak|utoc)$/i.test(file)) continue;
        if (await fileContains(file, MARKER_NEEDLES, signal)) return true;
    }
    return false;
}
