import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { z } from 'zod';
import { AppError } from '@shared/errors';

export type JsonReadResult<T> = { kind: 'missing' } | { kind: 'invalid'; error: unknown } | { kind: 'ok'; value: T };

/** Reads and validates a JSON file. Never throws for missing/corrupt files. */
export async function readJsonFile<S extends z.ZodType>(file: string, schema: S): Promise<JsonReadResult<z.output<S>>> {
    let text: string;
    try {
        text = await readFile(file, 'utf8');
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'missing' };
        return { kind: 'invalid', error };
    }
    try {
        const parsed = schema.safeParse(JSON.parse(text.replace(/^\uFEFF/, '')));
        return parsed.success ? { kind: 'ok', value: parsed.data } : { kind: 'invalid', error: parsed.error };
    } catch (error) {
        return { kind: 'invalid', error };
    }
}

const RENAME_RETRIES = 5;

/** Writes via a temp file + rename so a crash never leaves a half-written file. */
export async function writeJsonFileAtomic(file: string, data: unknown): Promise<void> {
    await writeTextFileAtomic(file, `${JSON.stringify(data, null, 2)}\n`);
}

export async function writeTextFileAtomic(file: string, text: string): Promise<void> {
    const temp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
    try {
        await mkdir(dirname(file), { recursive: true });
        await writeFile(temp, text, 'utf8');
        for (let attempt = 0; ; attempt++) {
            try {
                await rename(temp, file);
                return;
            } catch (error) {
                // Windows: the target can be briefly locked by AV/indexers.
                const code = (error as NodeJS.ErrnoException).code;
                if (attempt >= RENAME_RETRIES || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw error;
                await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)));
            }
        }
    } catch (error) {
        await rm(temp, { force: true }).catch(() => undefined);
        throw new AppError('IO', `Could not save ${file}`, { cause: error });
    }
}
