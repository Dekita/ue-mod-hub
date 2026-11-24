import { rm } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import type { ModloaderKind, ModloaderSource } from '@shared/types';
import { readJsonFile, writeJsonFileAtomic } from '../games/json-file';

export const RECORD_FILE = 'uemodhub.modloader.json';
export const LEGACY_CONFIG_FILE = 'palhub.config.json';
/** Folder in the game root that keeps files a loader install replaced (restored on uninstall). */
export const BACKUP_DIR = 'uemodhub.backup';

const placedSchema = z.object({
    /** Files relative to the game root, forward slashes. */
    files: z.array(z.string()),
    /** Directories this app created, relative to the game root. Removed on uninstall when empty. */
    dirs: z.array(z.string()),
});

const backupSchema = z.object({
    /** The replaced file, relative to the game root. */
    path: z.string(),
    /** Its saved copy, relative to the game root (under BACKUP_DIR). */
    backup: z.string(),
});

const loaderRecordSchema = placedSchema.extend({
    installedVersion: z.string().nullable(),
    installedFrom: z.enum(['github', 'nexus', 'url']).nullable() satisfies z.ZodType<ModloaderSource['type'] | null>,
    installedAt: z.string(),
    /** Files that were there before (another tool's) and were saved before being replaced. */
    backups: z.array(backupSchema).default([]),
});

const recordSchema = z.object({
    format: z.literal('uemodhub.modloader'),
    version: z.literal(2),
    loaders: z.object({ ue4ss: loaderRecordSchema.optional(), dna: loaderRecordSchema.optional() }) satisfies z.ZodType<
        Partial<Record<ModloaderKind, unknown>>
    >,
    /** Files bundled with the app (resources/app-mods) copied into the game. Removed with UE4SS. */
    appMods: placedSchema.nullable(),
});

/** The single-loader shape written before DNA support. */
const recordV1Schema = z.object({
    format: z.literal('uemodhub.modloader'),
    version: z.literal(1),
    loader: placedSchema
        .extend({
            kind: z.literal('ue4ss'),
            channel: z.enum(['stable', 'experimental', 'custom']),
            installedVersion: z.string().nullable(),
            installedAt: z.string(),
        })
        .nullable(),
    appMods: placedSchema.nullable(),
});

const anyRecordSchema = z.union([recordSchema, recordV1Schema]);

export type ModloaderRecord = z.infer<typeof recordSchema>;
export type LoaderRecord = z.infer<typeof loaderRecordSchema>;
export type PlacedFiles = z.infer<typeof placedSchema>;
export type BackupEntry = z.infer<typeof backupSchema>;

export const emptyRecord = (): ModloaderRecord => ({ format: 'uemodhub.modloader', version: 2, loaders: {}, appMods: null });

/** Converts the previous single-loader record (in memory; the new shape is written on the next change). */
export function migrateRecord(value: z.infer<typeof anyRecordSchema>): ModloaderRecord {
    if (value.version === 2) return value;
    const record = emptyRecord();
    record.appMods = value.appMods;
    if (value.loader) {
        const { files, dirs, installedVersion, installedAt, channel } = value.loader;
        record.loaders.ue4ss = { files, dirs, installedVersion, installedAt, installedFrom: channel === 'custom' ? 'url' : 'github', backups: [] };
    }
    return record;
}

export async function readRecord(root: string): Promise<ModloaderRecord | null> {
    const result = await readJsonFile(join(root, RECORD_FILE), anyRecordSchema);
    return result.kind === 'ok' ? migrateRecord(result.value) : null;
}

const isEmpty = (record: ModloaderRecord): boolean => !record.appMods && !record.loaders.ue4ss && !record.loaders.dna;

/** Writes the record, or deletes it when nothing is recorded any more. */
export async function writeRecord(root: string, record: ModloaderRecord): Promise<void> {
    const file = join(root, RECORD_FILE);
    if (isEmpty(record)) await rm(file, { force: true });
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

export function legacyVersion(legacy: LegacyRecord): string | null {
    return legacy.file?.replace(/^UE4SS_/i, '').replace(/\.zip$/i, '') ?? null;
}

export function isInside(root: string, path: string): boolean {
    const rel = relative(resolve(root), resolve(root, path));
    return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel) && !rel.split(sep).includes('..');
}

export function toRelative(root: string, path: string): string {
    return relative(root, path).split(sep).join('/');
}
