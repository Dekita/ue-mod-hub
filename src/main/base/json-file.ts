/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/base/json-file.ts
* 
* Reads JSON files validated against a schema and writes JSON or text files atomically.
* 
*/
import { copyFile, readFile } from 'node:fs/promises';
import type { z } from 'zod';
import { AppError } from '@shared/errors';
import { jsonText, writeFileAtomic } from './atomic-write';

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

/** Writes atomically (see base/atomic-write.ts); failures become IO errors. */
/** `writeJsonAtomic` (2-space indent) that reports failures as an AppError('IO'). */
export async function writeJsonFileAtomic(file: string, data: unknown): Promise<void> {
    await writeTextFileAtomic(file, jsonText(data, 2));
}

export async function writeTextFileAtomic(file: string, text: string): Promise<void> {
    try {
        await writeFileAtomic(file, text);
    } catch (error) {
        throw new AppError('IO', `Could not save ${file}`, { cause: error });
    }
}

/**
 * Before a state file is overwritten: when the file on disk does not validate (it is damaged, or a
 * newer version wrote it), a copy is kept next to it as `<file>.corrupt-<time>` first, so what could
 * not be read is never lost to the write. Returns the copy's path, or null when none was needed.
 * Throws IO when the copy could not be made: the caller must then not overwrite the file.
 */
export async function backupUnlessValid(file: string, schema: z.ZodType, now: () => number = Date.now): Promise<string | null> {
    const current = await readJsonFile(file, schema);
    if (current.kind !== 'invalid') return null;
    const aside = `${file}.corrupt-${now()}`;
    try {
        await copyFile(file, aside);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw new AppError('IO', `Could not keep a copy of the damaged file ${file} before changing it`, { cause: error });
    }
    return aside;
}
