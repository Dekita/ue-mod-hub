import { copyFile, lstat, mkdir, readFile, rename, rm } from 'node:fs/promises';
import { dirname, join, sep } from 'node:path';
import type { ModloaderKind } from '@shared/types';
import { writeTextFileAtomic } from '../games/json-file';
import { lockedError, relativeDirsOf, removeEmptyDirs, removeFiles } from './place';
import { BACKUP_DIR, LEGACY_CONFIG_FILE, readLegacyRecord, readRecord, toRelative, writeRecord } from './record';
import type { BackupEntry } from './record';
import { LOADER_LABELS } from './source';

export interface UninstallResult {
    /** False when nothing was recorded (no app install, no legacy record). */
    recorded: boolean;
    removed: number;
}

export interface UninstallOptions {
    /** Paths the loader must never remove (DNA's Saved folder). */
    isProtected?: (rel: string) => boolean;
    log?: (text: string) => void;
}

/** Drops the `ue4ss` section from the previous app's palhub.config.json, keeping everything else. */
export async function forgetLegacyRecord(root: string): Promise<void> {
    const file = join(root, LEGACY_CONFIG_FILE);
    const parsed: unknown = JSON.parse((await readFile(file, 'utf8')).replace(/^﻿/, ''));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
    const { ue4ss: _removed, ...rest } = parsed as Record<string, unknown>;
    await writeTextFileAtomic(file, JSON.stringify(rest, null, 4));
}

async function exists(path: string): Promise<boolean> {
    return lstat(path).then(
        () => true,
        () => false,
    );
}

/** Puts saved originals back where their file was removed. Returns the entries that could not be restored. */
async function restoreBackups(root: string, backups: BackupEntry[], removedFailed: string[], log: (text: string) => void): Promise<BackupEntry[]> {
    const remaining: BackupEntry[] = [];
    for (const entry of backups) {
        const target = join(root, ...entry.path.split('/'));
        const saved = join(root, ...entry.backup.split('/'));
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

    if (record && (entry || appMods)) {
        const files = [...(entry?.files ?? []), ...(appMods?.files ?? [])].filter(keep);
        const { removed, failed } = await removeFiles(root, files);
        const backups = await restoreBackups(root, entry?.backups ?? [], failed, log);
        const backupDirs = relativeDirsOf(root, (entry?.backups ?? []).map((b) => b.backup))
            .map((dir) => dir.split(sep).join('/'))
            .filter((dir) => dir === BACKUP_DIR || dir.startsWith(`${BACKUP_DIR}/`));
        await removeEmptyDirs(root, [...(entry?.dirs ?? []), ...(appMods?.dirs ?? []), ...backupDirs]);
        if (failed.length > 0) {
            const onlyFailed = (list: string[]) => list.filter((file) => failed.includes(file));
            if (entry) record.loaders[kind] = { ...entry, files: onlyFailed(entry.files), backups };
            if (appMods) record.appMods = { ...appMods, files: onlyFailed(appMods.files) };
            await writeRecord(root, record);
            throw lockedError(LOADER_LABELS[kind], failed);
        }
        delete record.loaders[kind];
        if (kind === 'ue4ss') record.appMods = null;
        await writeRecord(root, record);
        log(`Removed ${removed} file(s)`);
        return { recorded: true, removed };
    }

    if (kind !== 'ue4ss') return { recorded: false, removed: 0 };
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
        log(`Removed ${removed} file(s) recorded by the previous app`);
        return { recorded: true, removed };
    }
    return { recorded: false, removed: 0 };
}
