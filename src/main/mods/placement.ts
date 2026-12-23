/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/placement.ts
* 
* Moves mod files into and out of a game folder with backups, inside-root checks and rollback on
* failure.
* 
* Moving mod files into and out of a game folder. Every write is re-checked to stay inside the
* game root; overwritten originals are backed up and restored; failures roll back.
* 
*/
import { mkdir, rmdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { AppError } from '@shared/errors';
import type { Logger, ResolvedGame } from '../core';
import type { BackupRecord, FileRecord, ModRecord } from './store/manifest';
import { hashFile } from '../base/fs';
import { fileChanged } from '../game-files/sums';
import { isInside } from '../base/fs-paths';
import { assertRealInside, lstatOrNull, matchExistingCase, mkdirInside, moveFile, pruneEmptyDirs, resolveInside, unlinkIfExists } from './fsutil';
import type { InstallRules } from './plan/rule-engine';
import type { InstallLayout } from './plan/layout';
import { MOD_BACKUP_DIR } from '../game-files/app-files';

export interface GameContext {
    gameId: string;
    game: ResolvedGame;
    /** Absolute install dir. */
    root: string;
    layout: InstallLayout;
    /** Install rules for this game: the built-in Unreal profile merged with the game's own. */
    rules: InstallRules;
    /** Lower-cased absolute folders that are never removed when pruning (root, target folders…). */
    protectedDirs: ReadonlySet<string>;
    logger: Logger;
    /** Tells the user about a problem with this game's mod records that a log line would hide (a damaged manifest). */
    reportProblem?: (problem: string) => void;
}

export interface FileMove {
    /** Path relative to the source folder, forward slashes. */
    src: string;
    /** Path relative to the game root, forward slashes. */
    dest: string;
}

export interface Placement {
    files: FileRecord[];
    backups: BackupRecord[];
    /** Undoes everything this placement did (best effort, never throws). */
    rollback(): Promise<void>;
}

/** A mod key as a folder name (':' is not allowed in Windows paths). */
export const keyFolder = (key: string): string => key.replace(/:/g, '-');
const absFrom = (dir: string, rel: string): string => join(dir, ...rel.split('/'));

/** Where the original at `dest` is kept while the mod is installed: the first free name in the mod's backup folder. */
export async function uniqueBackupPath(ctx: GameContext, key: string, dest: string): Promise<string> {
    const base = `${MOD_BACKUP_DIR}/${keyFolder(key)}/${dest}`;
    for (let n = 0; ; n++) {
        const candidate = n === 0 ? base : `${base}.${n}`;
        if (!(await lstatOrNull(resolveInside(ctx.root, candidate)))) return candidate;
    }
}

/**
 * Moves files from `sourceDir` to their destinations, backing up anything already there.
 * On error everything done so far is undone before the error is rethrown.
 *
 * Undoing removes the placed files when the source is a staging folder (the archive still has them).
 * With `keepSource` the source is the only copy (a parked mod, a version moved aside), so undoing
 * moves every file back to where it came from instead.
 *
 * `known` are the records of files whose content is already known (a parked mod's, as it was
 * installed): one whose size still matches keeps its recorded hash rather than being read again.
 * A file edited in the app's own folder without changing size then counts as changed since install,
 * as it would after an edit in the game folder.
 */
export async function placeFiles(
    ctx: GameContext,
    key: string,
    sourceDir: string,
    moves: readonly FileMove[],
    options: { signal?: AbortSignal; onProgress?: (fraction: number) => void; keepSource?: boolean; known?: readonly FileRecord[] } = {},
): Promise<Placement> {
    const known = new Map((options.known ?? []).map((file) => [file.path.toLowerCase(), file]));
    const placed: { abs: string; src: string }[] = [];
    const backups: (BackupRecord & { abs: string; backupAbs: string })[] = [];
    const createdDirs: string[] = [];
    const files: FileRecord[] = [];

    const rollback = async (): Promise<void> => {
        for (const { abs, src } of placed.reverse()) {
            if (options.keepSource) {
                await mkdir(dirname(src), { recursive: true })
                    .then(() => moveFile(abs, src))
                    .catch((error: unknown) => ctx.logger.error(`rollback: could not move ${abs} back to ${src}`, error));
            } else {
                await unlinkIfExists(abs).catch((error: unknown) => ctx.logger.warn(`rollback: could not remove ${abs}`, error));
            }
        }
        for (const backup of backups.reverse()) {
            // Never over a file: one that could not be taken back out just above may be the mod's only copy.
            // The original then waits in its backup, where undoing the journal finds it.
            const inTheWay = await lstatOrNull(backup.abs).then((info) => info !== null, () => true);
            if (inTheWay) {
                ctx.logger.warn(`rollback: ${backup.path} is still in the way of its original, which stays in ${backup.backupPath}`);
                continue;
            }
            await moveFile(backup.backupAbs, backup.abs).catch((error: unknown) => ctx.logger.warn(`rollback: could not restore ${backup.path}`, error));
        }
        for (const dir of createdDirs.reverse()) await rmdir(dir).catch(() => undefined);
    };

    try {
        for (const [index, planned] of moves.entries()) {
            if (options.signal?.aborted) throw new AppError('CANCELLED', 'Cancelled');
            const move = { ...planned, dest: await matchExistingCase(ctx.root, planned.dest) };
            const abs = resolveInside(ctx.root, move.dest);
            // Checked before anything is created: a link out of the game folder gets no new folders behind it.
            createdDirs.push(...(await mkdirInside(ctx.root, dirname(abs))));

            const existing = await lstatOrNull(abs);
            if (existing) {
                if (!existing.isFile()) throw new AppError('FILE_CONFLICT', `Something other than a file is in the way: ${move.dest}`);
                const backupPath = await uniqueBackupPath(ctx, key, move.dest);
                const backupAbs = resolveInside(ctx.root, backupPath);
                createdDirs.push(...(await mkdirInside(ctx.root, dirname(backupAbs))));
                await moveFile(abs, backupAbs);
                backups.push({ path: move.dest, backupPath, abs, backupAbs });
            }

            const src = absFrom(sourceDir, move.src);
            const { size, sha1 } = await sumOf(src, known.get(planned.dest.toLowerCase()), options.signal);
            await moveFile(src, abs);
            placed.push({ abs, src });
            files.push({ path: move.dest, size, sha1 });
            options.onProgress?.((index + 1) / moves.length);
        }
    } catch (error) {
        await rollback();
        throw error instanceof AppError ? error : new AppError('IO', `Could not install the mod files: ${(error as Error).message}`, { cause: error });
    }
    return { files, backups: backups.map(({ path, backupPath }) => ({ path, backupPath })), rollback };
}

/** Size and hash of a file about to be placed: the recorded ones when the size still matches, else read from the file. */
async function sumOf(src: string, recorded: FileRecord | undefined, signal?: AbortSignal): Promise<{ size: number; sha1: string }> {
    if (recorded && recorded.size !== null && recorded.sha1 !== null) {
        const info = await lstatOrNull(src);
        if (info?.isFile() && info.size === recorded.size) return { size: recorded.size, sha1: recorded.sha1 };
    }
    return hashFile(src, signal);
}

export interface KeptFile {
    /** Relative to the game root. */
    path: string;
    /** Why the file was left where it is (shown to the user). */
    reason: string;
}

export interface Removal {
    /** Files that are still on disk because they could not be removed. */
    remainingFiles: FileRecord[];
    /** Backups that could not be put back. */
    remainingBackups: BackupRecord[];
    /** Files moved into the stash dir (when one was given), relative paths unchanged. */
    stashed: FileRecord[];
    /**
     * Files left alone on purpose: they changed since the mod installed them (a game update or the
     * user rewrote them), or could not be checked. Their backed-up originals are not put back over them.
     */
    kept: KeptFile[];
    /** Backups whose original is back in its place in the game. */
    restoredBackups: BackupRecord[];
}

/**
 * Why a recorded file must not be deleted, or null when it is still the mod's. A file whose size or
 * hash changed since install is no longer the mod's. Files imported from the old app have no hash: one
 * that replaced a game file whose `.bak` copy is gone may be the game's original again, so it stays.
 */
async function keepReason(ctx: GameContext, file: FileRecord, backup: BackupRecord | undefined): Promise<string | null> {
    if (file.sha1 === null || file.size === null) {
        if (!backup) return null;
        const saved = await lstatOrNull(resolveInside(ctx.root, backup.backupPath)).catch(() => null);
        return saved?.isFile() ? null : "Its backup is missing, so it may be the game's original file";
    }
    const changed = await fileChanged(resolveInside(ctx.root, file.path), { size: file.size, sha1: file.sha1 });
    return changed ? 'It changed since the mod installed it' : null;
}

/**
 * Removes a mod's files (or moves them into `stashDir`), tolerating files the user already
 * deleted, restores backed-up originals and prunes folders that became empty.
 *
 * Without a stash dir (uninstall) a file that is no longer the mod's (see `keepReason`), or whose
 * folder links outside the game folder, is kept and reported in `kept`. With a stash dir every
 * recorded file is moved aside, unless `keepChanged` says otherwise:
 *  - `true` (parking a disabled mod) leaves files that are no longer the mod's where they are, as
 *    uninstall does;
 *  - `'replaced'` (the mod is being updated or repaired) does so only for files that replaced a
 *    file of the game's (the mod holds a backup of it). Such a file that changed since is the
 *    game's again (a game update rewrote it): moving it aside and putting the older backup back
 *    would trade the game's current file for a stale one. The mod's other files are replaced by
 *    the new version whatever happened to them.
 */
export async function removeFiles(ctx: GameContext, record: ModRecord, stashDir?: string, options: { keepChanged?: boolean | 'replaced' } = {}): Promise<Removal> {
    const guard: 'all' | 'replaced' | null = !stashDir || options.keepChanged === true ? 'all' : options.keepChanged === 'replaced' ? 'replaced' : null;
    const restoredBackups: BackupRecord[] = [];
    const remainingFiles: FileRecord[] = [];
    const remainingBackups: BackupRecord[] = [];
    const stashed: FileRecord[] = [];
    const kept: KeptFile[] = [];
    const keptPaths = new Set<string>();
    const touchedDirs: string[] = [];
    const backupOf = new Map(record.backups.map((b) => [b.path.toLowerCase(), b]));

    for (const file of record.files) {
        const abs = resolveInside(ctx.root, file.path);
        const info = await lstatOrNull(abs).catch(() => null);
        // Already deleted by the user: nothing to remove, but its folder may now be empty.
        touchedDirs.push(dirname(abs));
        if (!info?.isFile()) continue;
        try {
            await assertRealInside(ctx.root, dirname(abs));
            const backup = backupOf.get(file.path.toLowerCase());
            if (guard === 'all' || (guard === 'replaced' && backup)) {
                const reason = await keepReason(ctx, file, backup);
                if (reason) {
                    kept.push({ path: file.path, reason });
                    keptPaths.add(file.path.toLowerCase());
                    continue;
                }
            }
        } catch (error) {
            ctx.logger.warn(`not removing ${file.path}`, error);
            kept.push({ path: file.path, reason: AppError.from(error).message });
            keptPaths.add(file.path.toLowerCase());
            continue;
        }
        try {
            if (stashDir) {
                const target = absFrom(stashDir, file.path);
                await mkdir(dirname(target), { recursive: true });
                await moveFile(abs, target);
                stashed.push(file);
            } else {
                await unlinkIfExists(abs);
            }
        } catch (error) {
            ctx.logger.warn(`could not remove ${file.path}`, error);
            remainingFiles.push(file);
        }
    }

    for (const backup of record.backups) {
        const abs = resolveInside(ctx.root, backup.path);
        const backupAbs = resolveInside(ctx.root, backup.backupPath);
        if (!(await lstatOrNull(backupAbs).catch(() => null))?.isFile()) continue;
        if (keptPaths.has(backup.path.toLowerCase())) {
            // The file there now is not the mod's: the older original stays in the backup folder.
            const entry = kept.find((k) => k.path.toLowerCase() === backup.path.toLowerCase());
            if (entry) entry.reason += `; the original from before the mod is still in ${backup.backupPath}`;
            continue;
        }
        if (await lstatOrNull(abs).catch(() => null)) {
            remainingBackups.push(backup);
            continue;
        }
        try {
            await mkdirInside(ctx.root, dirname(abs));
            await moveFile(backupAbs, abs);
            restoredBackups.push(backup);
            touchedDirs.push(dirname(backupAbs));
        } catch (error) {
            ctx.logger.warn(`could not restore ${backup.path}`, error);
            remainingBackups.push(backup);
        }
    }

    const targetRoot = resolveTargetDir(ctx, record);
    // Deepest first, so a parent is only checked after its children were pruned.
    const dirs = [...new Set(touchedDirs)].sort((a, b) => b.length - a.length);
    for (const dir of dirs) {
        const stopAt = isInside(targetRoot, dir) ? targetRoot : ctx.root;
        await pruneEmptyDirs(dir, stopAt, ctx.protectedDirs);
    }
    return { remainingFiles, remainingBackups, stashed, kept, restoredBackups };
}

function resolveTargetDir(ctx: GameContext, record: ModRecord): string {
    const rel = ctx.layout.dirs[record.target];
    return rel === '' ? ctx.root : resolveInside(ctx.root, rel);
}

/** What is needed of a mod's record to know which files in the game are its. */
export interface OwnedFiles {
    key: string;
    name: string;
    enabled: boolean;
    files: readonly { path: string }[];
}

/**
 * Which switched-on mod has each file in the game (by lower-case path), leaving out `ignoreKey`
 * (the mod being installed or updated). A disabled mod's files are not in the game.
 */
export function fileOwners<R extends OwnedFiles>(records: readonly R[], ignoreKey: string | null): Map<string, R> {
    const owners = new Map<string, R>();
    for (const record of records) {
        if (!record.enabled || record.key === ignoreKey) continue;
        for (const file of record.files) owners.set(file.path.toLowerCase(), record);
    }
    return owners;
}

/** Throws FILE_CONFLICT when any destination belongs to another enabled mod. */
export function assertNoConflicts(records: readonly ModRecord[], dests: readonly string[], ignoreKey: string): void {
    const owners = fileOwners(records, ignoreKey);
    const clashes = new Map<string, string[]>();
    for (const dest of dests) {
        const owner = owners.get(dest.toLowerCase());
        if (owner) clashes.set(owner.name, [...(clashes.get(owner.name) ?? []), dest]);
    }
    const first = [...clashes.entries()][0];
    if (first) {
        const [owner, paths] = first;
        const more = paths.length > 1 ? ` and ${paths.length - 1} more` : '';
        throw new AppError('FILE_CONFLICT', `"${owner}" already installed ${paths[0]}${more}. Disable or uninstall it first.`);
    }
}
