import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AppError } from '@shared/errors';
import { writeTextFileAtomic } from '../games/json-file';
import { relativeDirsOf, removeEmptyDirs, removeFiles } from './place';
import { LEGACY_CONFIG_FILE, readLegacyRecord, readRecord, toRelative, writeRecord } from './record';

export interface UninstallResult {
    /** False when nothing was recorded (no app install, no legacy record). */
    recorded: boolean;
    removed: number;
}

function lockedError(failed: string[]): AppError {
    return new AppError('IO', `${failed.length} UE4SS file(s) could not be removed, e.g. ${failed[0] ?? ''}. Close the game and try again.`);
}

/** Drops the `ue4ss` section from the previous app's palhub.config.json, keeping everything else. */
async function forgetLegacyRecord(root: string): Promise<void> {
    const file = join(root, LEGACY_CONFIG_FILE);
    const parsed: unknown = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
    const { ue4ss: _removed, ...rest } = parsed as Record<string, unknown>;
    await writeTextFileAtomic(file, JSON.stringify(rest, null, 4));
}

/**
 * Removes exactly the recorded files (loader + app mods), tolerating missing ones, then the
 * directories the install created if they are empty. Falls back to the previous app's record.
 */
export async function uninstallRecorded(root: string, log: (text: string) => void = () => undefined): Promise<UninstallResult> {
    const record = await readRecord(root);
    if (record && (record.loader || record.appMods)) {
        const files = [...(record.loader?.files ?? []), ...(record.appMods?.files ?? [])];
        const dirs = [...(record.loader?.dirs ?? []), ...(record.appMods?.dirs ?? [])];
        const { removed, failed } = await removeFiles(root, files);
        await removeEmptyDirs(root, dirs);
        if (failed.length > 0) {
            // Keep only what is still there on record so a retry finishes the job.
            const keep = (list: string[] = []) => list.filter((file) => failed.includes(file));
            await writeRecord(root, {
                ...record,
                loader: record.loader && { ...record.loader, files: keep(record.loader.files) },
                appMods: record.appMods && { ...record.appMods, files: keep(record.appMods.files) },
            });
            throw lockedError(failed);
        }
        await writeRecord(root, { ...record, loader: null, appMods: null });
        log(`Removed ${removed} file(s)`);
        return { recorded: true, removed };
    }

    const legacy = await readLegacyRecord(root);
    if (legacy) {
        const files: string[] = [];
        const dirs: string[] = [];
        for (const entry of legacy.entries) {
            try {
                ((await lstat(entry)).isDirectory() ? dirs : files).push(toRelative(root, entry));
            } catch {
                // already gone
            }
        }
        const { removed, failed } = await removeFiles(root, files);
        if (failed.length > 0) throw lockedError(failed);
        // The old record did not always list folders; parents of removed files are tried too (only removed when empty).
        await removeEmptyDirs(root, [...dirs, ...relativeDirsOf(root, files)]);
        await forgetLegacyRecord(root);
        log(`Removed ${removed} file(s) recorded by the previous app`);
        return { recorded: true, removed };
    }
    return { recorded: false, removed: 0 };
}
