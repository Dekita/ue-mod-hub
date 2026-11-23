import { rm } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import type { ModloaderChannel } from '@shared/types';
import { readJsonFile, writeJsonFileAtomic } from '../games/json-file';

export const RECORD_FILE = 'uemodhub.modloader.json';
export const LEGACY_CONFIG_FILE = 'palhub.config.json';

const placedSchema = z.object({
    /** Files relative to the game root, forward slashes. */
    files: z.array(z.string()),
    /** Directories this app created, relative to the game root. Removed on uninstall when empty. */
    dirs: z.array(z.string()),
});

const recordSchema = z.object({
    format: z.literal('uemodhub.modloader'),
    version: z.literal(1),
    loader: placedSchema
        .extend({
            kind: z.literal('ue4ss'),
            channel: z.enum(['stable', 'experimental', 'custom']) satisfies z.ZodType<ModloaderChannel>,
            installedVersion: z.string().nullable(),
            installedAt: z.string(),
        })
        .nullable(),
    /** Files bundled with the app (resources/app-mods) copied into the game. */
    appMods: placedSchema.nullable(),
});

export type ModloaderRecord = z.infer<typeof recordSchema>;
export type PlacedFiles = z.infer<typeof placedSchema>;

export const emptyRecord = (): ModloaderRecord => ({ format: 'uemodhub.modloader', version: 1, loader: null, appMods: null });

export async function readRecord(root: string): Promise<ModloaderRecord | null> {
    const result = await readJsonFile(join(root, RECORD_FILE), recordSchema);
    return result.kind === 'ok' ? result.value : null;
}

/** Writes the record, or deletes it when nothing is recorded any more. */
export async function writeRecord(root: string, record: ModloaderRecord): Promise<void> {
    const file = join(root, RECORD_FILE);
    if (!record.loader && !record.appMods) await rm(file, { force: true });
    else await writeJsonFileAtomic(file, record);
}

const legacySchema = z.object({
    ue4ss: z.object({ file: z.string().optional(), entries: z.array(z.string()) }).optional(),
});

export interface LegacyRecord {
    file: string | null;
    /** Absolute paths inside the game root (entries outside it are dropped). */
    entries: string[];
}

/** The previous app's `ue4ss` section of `<root>/palhub.config.json`, if it lists anything. */
export async function readLegacyRecord(root: string): Promise<LegacyRecord | null> {
    const result = await readJsonFile(join(root, LEGACY_CONFIG_FILE), legacySchema);
    if (result.kind !== 'ok' || !result.value.ue4ss) return null;
    const entries = result.value.ue4ss.entries.filter((entry) => isAbsolute(entry) && isInside(root, entry)).map((entry) => resolve(entry));
    if (entries.length === 0) return null;
    return { file: result.value.ue4ss.file ?? null, entries };
}

export function isInside(root: string, path: string): boolean {
    const rel = relative(resolve(root), resolve(root, path));
    return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel) && !rel.split(sep).includes('..');
}

export function toRelative(root: string, path: string): string {
    return relative(root, path).split(sep).join('/');
}
