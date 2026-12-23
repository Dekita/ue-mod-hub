/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/modloader/uninstall.ts
* 
* Removes an installed loader using its record and restores files it replaced.
* 
*/
import { copyFile, lstat, mkdir, readFile, rename, rm } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import type { ModloaderKind } from '@shared/types';
import { writeTextFileAtomic } from '../base/json-file';
import { lockedError, relativeDirsOf, removeEmptyDirs, removeFiles } from './place';
import { isBackupPath, isRecordedPath, readLegacyRecord, readRecord, toRelative, writeRecord } from './record';
import type { BackupEntry } from './record';
import { LOADER_LABELS } from './source';
import { pathExists as exists } from '../base/fs';
import { LOADER_BACKUP_DIR, legacyConfigPath } from '../game-files/app-files';

export interface UninstallResult {
    /** False when nothing was recorded (no app install, no legacy record). */
    recorded: boolean;
    removed: number;
    /** Recorded files left in place because they changed since the install (relative to root). */
    kept: string[];
}

export interface UninstallOptions {
    /** Paths the loader must never remove (DNA's Saved folder). */
    isProtected?: (rel: string) => boolean;
    log?: (text: string) => void;
    /**
     * What the loader generated itself (its log), relative to the game root: removed once the loader's
     * recorded files are gone, then `dirs` when they are empty. The player's own files are not listed here.
     */
    leftovers?: { files: string[]; dirs: string[] };
}

/** Drops the `ue4ss` section from the previous app's palhub.config.json (or its renamed copy), keeping everything else. */
export async function forgetLegacyRecord(root: string): Promise<void> {
    const file = await legacyConfigPath(root);
    if (!file) return;
    const parsed: unknown = JSON.parse((await readFile(file, 'utf8')).replace(/^﻿/, ''));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
    const { ue4ss: _removed, ...rest } = parsed as Record<string, unknown>;
    await writeTextFileAtomic(file, JSON.stringify(rest, null, 4));
}

/** Puts saved originals back where their file was removed. Returns the entries that could not be restored. */
async function restoreBackups(root: string, backups: BackupEntry[], removedFailed: string[], log: (text: string) => void): Promise<BackupEntry[]> {
    const remaining: BackupEntry[] = [];
    for (const entry of backups) {
        // The record is a file in the game folder: a path in it that leaves the folder, names one of the
        // app's own files, or a "saved copy" that is not in the backup folder is never moved.
        if (!isRecordedPath(root, entry.path) || !isBackupPath(root, entry.backup)) {
            log(`Skipped a saved copy the record names outside the game's backup folder: ${entry.backup}`);
            continue;
        }
        const target = resolve(root, entry.path);
        const saved = resolve(root, entry.backup);
        if (removedFailed.includes(entry.path)) {
            remaining.push(entry);
            continue;
        }
        if (!(await exists(saved))) continue;
        if (await exists(target)) {
            log(`Kept the saved copy of ${entry.path} in ${entry.backup}: a file of that name is there again`);
            continue;
        }
        try {
            await mkdir(dirname(target), { recursive: true });
            await rename(saved, target).catch(async () => {
                await copyFile(saved, target);
                await rm(saved, { force: true });
            });
            log(`Restored ${entry.path}`);
        } catch {
            remaining.push(entry);
        }
    }
    return remaining;
}

/** After the loader's files are gone: its own leftovers (logs), then the folders that held them, when empty. */
async function removeLeftovers(root: string, options: UninstallOptions, log: (text: string) => void): Promise<void> {
    const leftovers = options.leftovers;
    if (!leftovers) return;
    const files = leftovers.files.filter((rel) => !options.isProtected?.(rel));
    const { removed } = await removeFiles(root, files);
    if (removed > 0) log(`Removed ${removed} log file(s) the loader left`);
    await removeEmptyDirs(root, leftovers.dirs);
}

/**
 * Removes exactly the recorded files of one loader (for UE4SS also the bundled app mods), tolerating
 * missing ones, restores originals it had saved, then removes the folders the install created when they
 * are empty. Protected paths are never touched. Locked files (game running) keep their place in the
 * record so a retry finishes the job. UE4SS falls back to the previous app's record.
 */
export async function uninstallLoader(root: string, kind: ModloaderKind, options: UninstallOptions = {}): Promise<UninstallResult> {
    const log = options.log ?? (() => undefined);
    const keep = (rel: string) => !options.isProtected?.(rel);
    const record = await readRecord(root);
    const entry = record?.loaders[kind];
    const appMods = kind === 'ue4ss' ? (record?.appMods ?? null) : null;
    // Parts the app installed (e.g. DNA's per-game profile) go with their loader.
    const parts = Object.entries(record?.parts?.[kind] ?? {});

    if (record && (entry || appMods || parts.length > 0)) {
        const partFiles = parts.flatMap(([, part]) => part.files);
        const partBackups = parts.flatMap(([, part]) => part.backups);
        // `readRecord` already dropped unusable paths; checked again here, where the files are deleted.
        const files = [...(entry?.files ?? []), ...partFiles, ...(appMods?.files ?? [])].filter(keep).filter((rel) => isRecordedPath(root, rel));
        const sums = Object.assign({}, appMods?.sums, ...parts.map(([, part]) => part.sums), entry?.sums);
        const { removed, failed, kept } = await removeFiles(root, files, sums);
        for (const file of kept) log(`Kept ${file}: it changed since it was installed`);
        const allBackups = [...(entry?.backups ?? []), ...partBackups];
        const backups = await restoreBackups(root, allBackups, failed, log);
        const backupDirs = relativeDirsOf(root, allBackups.map((b) => b.backup))
            .map((dir) => dir.split(sep).join('/'))
            .filter((dir) => dir === LOADER_BACKUP_DIR || dir.startsWith(`${LOADER_BACKUP_DIR}/`));
        await removeEmptyDirs(root, [...(entry?.dirs ?? []), ...parts.flatMap(([, part]) => part.dirs), ...(appMods?.dirs ?? []), ...backupDirs]);
        if (failed.length > 0) {
            const onlyFailed = (list: string[]) => list.filter((file) => failed.includes(file));
            if (entry) record.loaders[kind] = { ...entry, files: onlyFailed(entry.files), backups };
            if (appMods) record.appMods = { ...appMods, files: onlyFailed(appMods.files) };
            if (parts.length > 0 && record.parts) {
                record.parts[kind] = Object.fromEntries(parts.map(([id, part]) => [id, { ...part, files: onlyFailed(part.files), backups: entry ? [] : backups }]));
            }
            await writeRecord(root, record);
            throw lockedError(LOADER_LABELS[kind], failed);
        }
        delete record.loaders[kind];
        if (record.parts) delete record.parts[kind];
        if (kind === 'ue4ss') record.appMods = null;
        await writeRecord(root, record);
        await removeLeftovers(root, options, log);
        log(`Removed ${removed} file(s)`);
        return { recorded: true, removed, kept };
    }

    if (kind !== 'ue4ss') return { recorded: false, removed: 0, kept: [] };
    const legacy = await readLegacyRecord(root);
    if (legacy) {
        const files: string[] = [];
        const dirs: string[] = [];
        for (const item of legacy.entries) {
            try {
                ((await lstat(item)).isDirectory() ? dirs : files).push(toRelative(root, item));
            } catch {
                // already gone
            }
        }
        const { removed, failed } = await removeFiles(root, files);
        if (failed.length > 0) throw lockedError(LOADER_LABELS.ue4ss, failed);
        // The old record did not always list folders; parents of removed files are tried too (only removed when empty).
        await removeEmptyDirs(root, [...dirs, ...relativeDirsOf(root, files)]);
        await forgetLegacyRecord(root);
        await removeLeftovers(root, options, log);
        log(`Removed ${removed} file(s) recorded by the previous app`);
        return { recorded: true, removed, kept: [] };
    }
    return { recorded: false, removed: 0, kept: [] };
}
