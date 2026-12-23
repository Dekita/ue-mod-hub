/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/modloader/record.ts
* 
* Defines and reads the install record that tracks files a mod loader placed in a game.
* 
*/
import { rm } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import type { ModloaderKind, ModloaderSource } from '@shared/types';
import { isInside as isStrictlyInside } from '../base/fs-paths';
import { readJsonFile, writeJsonFileAtomic } from '../base/json-file';
import { LOADER_BACKUP_DIR, MODLOADER_RECORD_FILE, isAppOwnedPath, legacyConfigPath } from '../game-files/app-files';
import type { FileSum } from '../game-files/sums';


const fileSumSchema = z.object({ size: z.number().int().nonnegative(), sha1: z.string().regex(/^[0-9a-f]{40}$/) }) satisfies z.ZodType<FileSum>;

const placedSchema = z.object({
    /** Files relative to the game root, forward slashes. */
    files: z.array(z.string()),
    /** Directories this app created, relative to the game root. Removed on uninstall when empty. */
    dirs: z.array(z.string()),
    /**
     * Size and SHA-1 of each file as the install left it, by path. A file that no longer matches is not
     * the loader's any more and is never removed. Missing in records written before this was added.
     */
    sums: z.record(z.string(), fileSumSchema).optional(),
});

const backupSchema = z.object({
    /** The replaced file, relative to the game root. */
    path: z.string(),
    /** Its saved copy, relative to the game root (under LOADER_BACKUP_DIR). */
    backup: z.string(),
});

/** Where an installed loader came from: one of its sources, or a file the user dropped. */
export type LoaderInstallFrom = ModloaderSource['type'] | 'file';

const loaderRecordSchema = placedSchema.extend({
    installedVersion: z.string().nullable(),
    /** 'file': an archive the user dropped on the app. */
    installedFrom: z.enum(['github', 'nexus', 'url', 'file']).nullable() satisfies z.ZodType<LoaderInstallFrom | null>,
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
    /**
     * Files older builds copied into the game from their bundled mods (the removed resources/app-mods).
     * Nothing writes it now: it is only read from existing records so UE4SS uninstall still removes them.
     */
    appMods: placedSchema.nullable(),
    /** Loader parts (e.g. DNA's per-game profile) the app installed, by loader then part id. Removed with the loader. */
    parts: z
        .object({ ue4ss: z.record(z.string(), loaderRecordSchema).optional(), dna: z.record(z.string(), loaderRecordSchema).optional() })
        .optional(),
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
export type FileSums = Record<string, FileSum>;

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

/** `rel` as Windows reads it: forward slashes, no empty or "." parts, no dots or spaces at the end of a name. */
export function plainRelative(rel: string): string {
    return rel
        .split(/[\\/]/)
        .map((segment) => segment.replace(/[. ]+$/, ''))
        .filter((segment) => segment !== '')
        .join('/');
}

/** True when `rel` (relative to the game root) is one of the app's own files or folders there, however it is spelled. */
export function isAppOwned(rel: string): boolean {
    return isAppOwnedPath(plainRelative(rel));
}

/**
 * True when a path from the record is one the app may delete, move or restore: relative, inside the
 * game root, and not one of the app's own files. The record sits in the game folder, where anything
 * can write it, so nothing it says is acted on without this.
 */
export function isRecordedPath(root: string, rel: string): boolean {
    if (rel === '' || rel.includes('\u0000') || isAbsolute(rel) || /^[\\/]|^[a-z]:/i.test(rel)) return false;
    if (rel.split(/[\\/]/).includes('..')) return false;
    return isInside(root, rel) && !isAppOwned(rel);
}

/** True when `rel` is where an install saves an original: inside the game root's LOADER_BACKUP_DIR. */
export function isBackupPath(root: string, rel: string): boolean {
    if (rel === '' || rel.includes('\u0000') || isAbsolute(rel) || /^[\\/]|^[a-z]:/i.test(rel) || rel.split(/[\\/]/).includes('..')) return false;
    const plain = plainRelative(rel).toLowerCase();
    return isInside(root, rel) && plain.startsWith(`${LOADER_BACKUP_DIR.toLowerCase()}/`);
}

function cleanPlaced<T extends PlacedFiles>(root: string, placed: T): T {
    const usable = (rel: string): boolean => isRecordedPath(root, rel);
    const out: T = { ...placed, files: placed.files.filter(usable), dirs: placed.dirs.filter(usable) };
    if (placed.sums) out.sums = Object.fromEntries(Object.entries(placed.sums).filter(([rel]) => usable(rel)));
    return out;
}

const cleanLoader = (root: string, entry: LoaderRecord): LoaderRecord => ({
    ...cleanPlaced(root, entry),
    backups: entry.backups.filter((backup) => isRecordedPath(root, backup.path) && isBackupPath(root, backup.backup)),
});

/** The record without any path that leaves the game folder or names one of the app's own files (see `isRecordedPath`). */
export function cleanRecord(root: string, record: ModloaderRecord): ModloaderRecord {
    const out: ModloaderRecord = { ...record, loaders: {}, appMods: record.appMods ? cleanPlaced(root, record.appMods) : null };
    for (const kind of ['ue4ss', 'dna'] as const) {
        const entry = record.loaders[kind];
        if (entry) out.loaders[kind] = cleanLoader(root, entry);
    }
    if (record.parts) {
        out.parts = {};
        for (const kind of ['ue4ss', 'dna'] as const) {
            const parts = record.parts[kind];
            if (parts) out.parts[kind] = Object.fromEntries(Object.entries(parts).map(([id, part]) => [id, cleanLoader(root, part)]));
        }
    }
    return out;
}

/**
 * The record of `root`, its shape checked and its paths too: one that leaves the game folder or names
 * one of the app's own files is dropped, so no caller can be made to delete or move such a file.
 */
export async function readRecord(root: string): Promise<ModloaderRecord | null> {
    const result = await readJsonFile(join(root, MODLOADER_RECORD_FILE), anyRecordSchema);
    return result.kind === 'ok' ? cleanRecord(root, migrateRecord(result.value)) : null;
}

const hasParts = (record: ModloaderRecord): boolean => Object.values(record.parts ?? {}).some((parts) => Object.keys(parts ?? {}).length > 0);
const isEmpty = (record: ModloaderRecord): boolean => !record.appMods && !record.loaders.ue4ss && !record.loaders.dna && !hasParts(record);

/** Writes the record, or deletes it when nothing is recorded any more. */
export async function writeRecord(root: string, record: ModloaderRecord): Promise<void> {
    const file = join(root, MODLOADER_RECORD_FILE);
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

/** The previous app's `ue4ss` section of `<root>/palhub.config.json` (or its renamed copy), if it lists anything. */
export async function readLegacyRecord(root: string): Promise<LegacyRecord | null> {
    const file = await legacyConfigPath(root);
    if (!file) return null;
    const result = await readJsonFile(file, legacySchema);
    if (result.kind !== 'ok' || !result.value.ue4ss) return null;
    const entries = result.value.ue4ss.entries
        .filter((entry) => isAbsolute(entry) && isInside(root, entry))
        .map((entry) => resolve(entry))
        // Never the app's own files, whatever that record lists.
        .filter((entry) => !isAppOwned(toRelative(resolve(root), entry)));
    if (entries.length === 0) return null;
    return { file: result.value.ue4ss.file ?? null, entries };
}

export function legacyVersion(legacy: LegacyRecord): string | null {
    return legacy.file?.replace(/^UE4SS_/i, '').replace(/\.zip$/i, '') ?? null;
}

/**
 * True when `path` (absolute, or relative to `root`) is strictly inside `root`. Unlike
 * `base/fs-paths` `isInside`, a relative path is resolved against the game root, not the cwd.
 */
export function isInside(root: string, path: string): boolean {
    return isStrictlyInside(resolve(root), resolve(root, path));
}

export function toRelative(root: string, path: string): string {
    return relative(root, path).split(sep).join('/');
}
