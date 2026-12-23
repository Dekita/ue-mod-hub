/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/journal.ts
*
* Remembers the one mod operation in progress on a game, so that one cut short (the app was killed,
* the PC lost power) is undone the next time the game's mods are touched.
*
* `<game root>/uemodhub.journal.json` is written before an install, enable or disable moves its first
* file and removed once the manifest describes the result. While it exists the operation is either
* finished (the manifest no longer holds the record the journal started from: only its leftover
* folders are removed) or not (the manifest still holds it: every file is taken back to where it was).
* Nothing is guessed: only paths the journal names are touched, and a mod's only copy of a file is
* moved, never deleted.
*
* Settling can be run any number of times. The journal may outlive the operation it describes (a
* scanner or sync tool held the file when it was to be removed), so each pass leaves the journal
* describing only what is still to do, a file in the game is deleted only when it is the one the
* journal says was placed (same size and hash), and a manifest that cannot be read in full never
* counts as proof that the operation was saved.
*
*/
import { lstat, mkdir, readdir, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { MOD_KEY_PATTERN } from '@shared/contract';
import { AppError } from '@shared/errors';
import { writeFileAtomic } from '../base/atomic-write';
import { hashFile, isFile, walkTree } from '../base/fs';
import { isInside } from '../base/fs-paths';
import { readJsonFile } from '../base/json-file';
import { MOD_BACKUP_DIR, MOD_JOURNAL_FILE } from '../game-files/app-files';
import { assertRealInside, lstatOrNull, matchExistingCase, mkdirInside, moveFile, partPath, pruneEmptyDirs, resolveInside, unlinkIfExists } from './fsutil';
import { placeFiles, uniqueBackupPath } from './placement';
import type { GameContext } from './placement';
import { fileRecordSchema, manifestFileState, modRecordSchema, readManifest, relPath, writeManifest } from './store/manifest';
import type { BackupRecord, FileRecord, Manifest, ModRecord } from './store/manifest';

/** Size and SHA-1 of a file, as recorded for a mod's files. */
const fileSumSchema = z.object({ size: z.number().int().nonnegative(), sha1: z.string().regex(/^[0-9a-f]{40}$/) });
export type FileSum = z.infer<typeof fileSumSchema>;

const journalSchema = z.object({
    format: z.literal('uemodhub.journal'),
    version: z.literal(1),
    op: z.enum(['install', 'enable', 'disable']),
    key: z.string().regex(MOD_KEY_PATTERN),
    /** The mod's record in the manifest when the operation began (null: it had none). */
    before: modRecordSchema.nullable(),
    /** Files of `before` moved out of the game into `dir` (a stash or the park folder): put back when undoing. */
    aside: z.object({ dir: relPath, files: z.array(fileRecordSchema) }).nullable(),
    /**
     * Files being placed into the game. `backup` is where the file that was at `dest` goes first (null:
     * nothing was there). `source` is the folder they are moved from when it holds their only copy (the
     * park folder, same relative paths); null when they come from a staging folder and can be deleted.
     * `placed` is the size and hash of the file being placed (null: not known, as in a journal written
     * before they were recorded): undoing deletes a file at `dest` only when it is that file.
     */
    placing: z
        .object({ source: relPath.nullable(), entries: z.array(z.object({ dest: relPath, backup: relPath.nullable(), placed: fileSumSchema.nullable().default(null) })) })
        .nullable(),
    /** Folders that are no longer needed once the operation is finished. */
    discard: z.array(relPath),
    /**
     * Written after a failure whose files could not all be put back: `before` is then the record of
     * what is in the game, and the files of `aside` are still to be added to it, whatever the manifest
     * holds for the mod (it may not have been saved since). Such a journal never counts as saved.
     */
    putBack: z.boolean().optional(),
});

export type Journal = z.infer<typeof journalSchema>;
export type JournalEntry = Omit<Journal, 'format' | 'version'>;
type Placing = NonNullable<Journal['placing']>;

export function journalPath(gameRoot: string): string {
    return join(gameRoot, MOD_JOURNAL_FILE);
}

export async function writeJournal(gameRoot: string, entry: JournalEntry): Promise<void> {
    const valid = journalSchema.parse({ format: 'uemodhub.journal', version: 1, ...entry });
    await writeFileAtomic(journalPath(gameRoot), `${JSON.stringify(valid)}\n`);
}

export async function clearJournal(gameRoot: string): Promise<void> {
    await unlinkIfExists(journalPath(gameRoot));
}

/**
 * Removes the journal of an operation that is settled (saved, or undone). Not being able to (a
 * scanner or sync tool holds the file) is not a failure of the operation: what the journal still
 * says is already true on disk, so the next look at the game finds nothing to do and removes it.
 */
export async function dropJournal(ctx: GameContext): Promise<void> {
    await clearJournal(ctx.root).catch((error: unknown) => ctx.logger.warn('could not remove the mod journal; it is removed the next time this game is looked at', error));
}

/** True when the file at `abs` has the size and hash of `sum`. False when it cannot be read: a file that cannot be checked is never deleted on a guess. */
export async function hasSum(abs: string, sum: FileSum): Promise<boolean> {
    try {
        if ((await lstat(abs)).size !== sum.size) return false;
        return (await hashFile(abs)).sha1 === sum.sha1;
    } catch {
        return false;
    }
}

/** True when both files can be read and hold the same bytes. */
export async function sameContent(a: string, b: string): Promise<boolean> {
    try {
        const [first, second] = await Promise.all([lstat(a), lstat(b)]);
        if (!first.isFile() || !second.isFile() || first.size !== second.size) return false;
        return (await hashFile(a)).sha1 === (await hashFile(b)).sha1;
    } catch {
        return false;
    }
}

/** `rel` (relative to the game root) as an absolute path; throws unless it is inside the app's backup folder. */
function ownPath(ctx: GameContext, rel: string): string {
    const abs = resolveInside(ctx.root, rel);
    if (!isInside(join(ctx.root, MOD_BACKUP_DIR), abs)) throw new AppError('FORBIDDEN', `Not one of the app's folders: ${rel}`);
    return abs;
}

const fromDir = (dir: string, rel: string): string => join(dir, ...rel.split('/'));

/** Removes one of the app's own folders, then its parents in the backup folder that became empty. */
async function discardOwnDir(ctx: GameContext, rel: string): Promise<void> {
    const abs = ownPath(ctx, rel);
    await rm(abs, { recursive: true, force: true }).catch(() => undefined);
    await pruneEmptyDirs(dirname(abs), ctx.root, ctx.protectedDirs);
}

/**
 * Removes one of the app's own folders once its files were moved back into the game. A file that is
 * still in it was not one of those (it may be the only copy of something), so the folder then stays.
 */
async function discardEmptied(ctx: GameContext, rel: string): Promise<void> {
    const abs = ownPath(ctx, rel);
    const left = (await walkTree(abs, { follow: false, skipErrors: true })).filter((item) => !item.info.isDirectory());
    if (left.length > 0) {
        ctx.logger.warn(`kept ${rel}: ${left.length} file(s) in it are not part of the change that was undone`);
        return;
    }
    await discardOwnDir(ctx, rel);
}

/**
 * What placing files at `dests` is about to do, worked out before the first file moves: for every
 * destination that holds a file now, the backup path `placeFiles` will move it to.
 */
export async function planPlacing(
    ctx: GameContext,
    key: string,
    dests: readonly string[],
    source: string | null,
    sums: ReadonlyMap<string, FileSum> = new Map(),
): Promise<Placing> {
    const entries: Placing['entries'] = [];
    for (const planned of dests) {
        const dest = await matchExistingCase(ctx.root, planned);
        const existing = await lstatOrNull(resolveInside(ctx.root, dest));
        entries.push({ dest, backup: existing ? await uniqueBackupPath(ctx, key, dest) : null, placed: sums.get(planned.toLowerCase()) ?? null });
    }
    return { source, entries };
}

/**
 * Takes a placement that did not finish back out of the game: placed files go back to their source
 * (or are deleted when they came from a staging folder) and the originals they replaced come back
 * from their backups. Returns how many files could not be dealt with.
 *
 * Safe to run again over the same journal: a file is only taken out of the game when it is the one
 * that was placed. Where something was at the destination before, that is known by the original
 * being in the backup the journal gave it: what is at the destination then got there after the
 * original left, whole or not (a copy that was cut short has neither the size nor the hash of the
 * file), so it goes and the original comes back. Where nothing was there before, a file from a
 * staging folder must have the recorded size and hash, so what an earlier pass (or the user) put
 * there since is left alone.
 */
async function undoPlacing(ctx: GameContext, placing: Placing): Promise<number> {
    const sourceDir = placing.source === null ? null : ownPath(ctx, placing.source);
    let stuck = 0;
    for (const entry of [...placing.entries].reverse()) {
        try {
            const abs = resolveInside(ctx.root, entry.dest);
            const backupAbs = entry.backup === null ? null : ownPath(ctx, entry.backup);
            const backedUp = backupAbs !== null && (await isFile(backupAbs));
            // The copy of a move across drives that never became the file (see moveFile).
            await unlinkIfExists(partPath(abs));
            let present = await isFile(abs);
            if (sourceDir !== null) {
                // Still in its source: it never moved, and whatever is at the destination is not the mod's.
                // And while the original that was here is not in its backup, it is still the file at the destination.
                const src = fromDir(sourceDir, entry.dest);
                if (present && (entry.backup === null || backedUp) && !(await isFile(src))) {
                    await mkdir(dirname(src), { recursive: true });
                    await moveFile(abs, src);
                    present = false;
                }
            } else if (present && backedUp) {
                // What was here is in its backup, so this is what the placement put in its place.
                await unlinkIfExists(abs);
                present = false;
            } else if (present && entry.backup === null) {
                // Nothing was here before: this is the new file, unless it is not the file that was being placed.
                if (entry.placed === null || (await hasSum(abs, entry.placed))) {
                    await unlinkIfExists(abs);
                    present = false;
                } else {
                    ctx.logger.warn(`left ${entry.dest} alone: it is not the file the unfinished change placed`);
                }
            }
            if (backupAbs !== null && backedUp && !present) {
                await assertRealInside(ctx.root, dirname(abs));
                await moveFile(backupAbs, abs);
            }
            // Its backup folder may have been made without the file ever getting there.
            if (backupAbs !== null) await pruneEmptyDirs(dirname(backupAbs), ctx.root, ctx.protectedDirs);
            await pruneEmptyDirs(dirname(abs), ctx.root, ctx.protectedDirs);
        } catch (error) {
            ctx.logger.error(`could not undo ${entry.dest}`, error);
            stuck++;
        }
    }
    return stuck;
}

/**
 * Moves the files of `files` that are in `dir` back into the game and returns `base` with them added
 * (and the originals they covered recorded as backups). `ok` is false when they could not all be
 * moved: they are then all still in `dir` and the record is `base` unchanged.
 * `known` are the backups the mod had before its files were moved out: a file it had taken over from
 * another mod (see `owner`) keeps that note when it is covered again.
 */
export async function putBack(
    ctx: GameContext,
    base: ModRecord,
    dir: string,
    files: readonly FileRecord[],
    known: readonly BackupRecord[] = base.backups,
): Promise<{ record: ModRecord; ok: boolean }> {
    const present: FileRecord[] = [];
    for (const file of files) if (await isFile(fromDir(dir, file.path))) present.push(file);
    if (present.length === 0) return { record: base, ok: true };
    try {
        const placement = await placeFiles(ctx, base.key, dir, present.map((f) => ({ src: f.path, dest: f.path })), { keepSource: true });
        const placed = new Set(placement.files.map((f) => f.path.toLowerCase()));
        const covered = new Set(placement.backups.map((b) => b.path.toLowerCase()));
        const ownerOf = new Map(known.flatMap((b) => (b.owner ? [[b.path.toLowerCase(), b.owner] as const] : [])));
        const backups = placement.backups.map((b) => {
            const owner = ownerOf.get(b.path.toLowerCase());
            return owner ? { ...b, owner } : b;
        });
        return {
            ok: true,
            record: {
                ...base,
                files: [...base.files.filter((f) => !placed.has(f.path.toLowerCase())), ...placement.files],
                backups: [...base.backups.filter((b) => !covered.has(b.path.toLowerCase())), ...backups],
            },
        };
    } catch (error) {
        ctx.logger.error(`could not move the files of ${base.key} back into the game; they are kept in ${dir}`, error);
        return { record: base, ok: false };
    }
}

function upsert(manifest: Manifest, record: ModRecord): Manifest {
    return { ...manifest, mods: [...manifest.mods.filter((m) => m.key !== record.key), record] };
}

const sameRecord = (a: ModRecord | null, b: ModRecord | null): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The journal on disk when it can be read, else null. */
async function readJournal(ctx: GameContext): Promise<Journal | null> {
    const read = await readJsonFile(journalPath(ctx.root), journalSchema);
    return read.kind === 'ok' ? read.value : null;
}

/**
 * Undoes the placement the journal describes and writes the journal again without it, so that what is
 * done next (putting the previous version back from its stash) is never followed by a second undo of
 * the same placement: the files put back sit at the paths the new ones were placed at. Returns false
 * when a file could not be dealt with or the journal could not be written; it then still describes
 * the whole change and nothing else has been done.
 */
async function settlePlacing(ctx: GameContext, journal: Journal): Promise<boolean> {
    if (!journal.placing) return true;
    if ((await undoPlacing(ctx, journal.placing)) > 0) return false;
    // With nothing to put back afterwards a second pass over the same placement finds nothing to do.
    if (!journal.aside) return true;
    try {
        await writeJournal(ctx.root, { ...journal, placing: null });
        return true;
    } catch (error) {
        ctx.logger.error('could not update the mod journal', error);
        return false;
    }
}

/**
 * For a failure that is handled while the app is running, before the previous version is put back
 * from its stash: see `settlePlacing`. Returns false when that has to be left to the next operation
 * on the game (the journal still says everything, and the stash is untouched).
 */
export async function undoJournalledPlacing(ctx: GameContext): Promise<boolean> {
    const journal = await readJournal(ctx);
    return journal ? settlePlacing(ctx, journal) : true;
}

/** True when one of `files` is in `dir`. */
async function holdsAny(dir: string, files: readonly FileRecord[]): Promise<boolean> {
    for (const file of files) if (await isFile(fromDir(dir, file.path))) return true;
    return false;
}

/** True when `dir` (one of the app's folders) holds a file the record says is parked. */
async function holdsParked(ctx: GameContext, rel: string, record: ModRecord | null): Promise<boolean> {
    if (!record?.parked) return false;
    return holdsAny(ownPath(ctx, rel), record.files);
}

/**
 * Settles the operation the journal describes, if there is one (the caller holds the game's lock).
 * Returns false when there was no journal. Throws IO when files could not be moved back (the game is
 * running): the journal stays, so the next attempt tries again before anything else happens.
 */
export async function recoverJournal(ctx: GameContext): Promise<boolean> {
    const path = journalPath(ctx.root);
    const read = await readJsonFile(path, journalSchema);
    if (read.kind === 'missing') return false;
    if (read.kind === 'invalid') {
        if ((read.error as NodeJS.ErrnoException | null)?.code) throw new AppError('IO', 'Could not read the record of an unfinished mod change', { cause: read.error });
        // Unreadable: nothing in it can be trusted, so nothing is moved or removed on its word.
        const aside = `${path}.corrupt-${Date.now()}`;
        ctx.logger.warn(`mod journal is invalid, moved to ${aside}`);
        await rename(path, aside).catch(() => undefined);
        return false;
    }
    const journal = read.value;
    const manifest = await readManifest(ctx.root, ctx.layout, ctx.logger, undefined, ctx.reportProblem);
    const state = await manifestFileState(ctx.root);
    const current = manifest.mods.find((m) => m.key === journal.key) ?? null;

    // Saved means the manifest holds something else for this mod than the journal started from. Only
    // a manifest that can be believed says so: a record that is missing from a damaged manifest, or
    // a manifest that is gone, is a manifest that lost it, not an operation that finished.
    const believable = state === 'ok' || (state === 'damaged' && current !== null);
    // A journal that still owes files to the game (see `putBack`) is never one of a saved operation:
    // whichever record the manifest holds, the files in the folder are not in it yet.
    const owed = journal.putBack === true;
    if (believable && !owed && !sameRecord(current, journal.before)) {
        // The manifest was saved after the files were in place: only the clean-up was missed.
        for (const dir of journal.discard) {
            if (await holdsParked(ctx, dir, current)) continue;
            // Turning a mod on leaves its park folder empty; what is still in it was never the mod's to place.
            if (journal.op === 'enable') await discardEmptied(ctx, dir);
            else await discardOwnDir(ctx, dir);
        }
        await dropJournal(ctx);
        return true;
    }

    const stuckError = (): AppError => {
        const name = journal.before?.name ?? journal.key;
        return new AppError('IO', `An unfinished change to "${name}" could not be undone (its files may be in use). Close the game and try again.`);
    };
    const lost = !owed && !sameRecord(current, journal.before);
    if (lost && journal.placing && journal.aside && !(await holdsAny(ownPath(ctx, journal.aside.dir), journal.aside.files))) {
        // The previous version is not in its stash any more, and a stash is only emptied once the new
        // version was saved (or everything was put back). Without a manifest to say which, the files
        // in the game are the only copy there is: they stay, and nothing more is done on a guess.
        ctx.logger.warn(`the mod list no longer holds ${journal.key} and its previous files are gone: left an unfinished ${journal.op} as it is`);
        await dropJournal(ctx);
        return true;
    }
    if (lost) ctx.logger.warn(`the mod list no longer holds ${journal.key} as an unfinished ${journal.op} found it; its files are put back and its record with them`);
    else if (owed) ctx.logger.warn(`putting back the files of ${journal.key} that a failed ${journal.op} left in ${journal.aside?.dir ?? 'its folder'}`);
    else ctx.logger.warn(`undoing an unfinished ${journal.op} of ${journal.key}`);
    if (!(await settlePlacing(ctx, journal))) throw stuckError();
    if (journal.aside && journal.before) {
        const dir = ownPath(ctx, journal.aside.dir);
        const back = await putBack(ctx, journal.before, dir, journal.aside.files);
        if (!back.ok) throw stuckError();
        if (!sameRecord(back.record, current)) await writeManifest(ctx.root, upsert(manifest, back.record));
        await discardEmptied(ctx, journal.aside.dir);
    } else if (journal.before && (lost || (owed && !sameRecord(current, journal.before)))) {
        // Its files are where the record says (a parked mod's are back in its park folder).
        await writeManifest(ctx.root, upsert(manifest, journal.before));
    }
    await dropJournal(ctx);
    return true;
}

/**
 * Stash folders (`uemodhub-backups/.stash-*`) with no journal: left by a version of the app from
 * before the journal. A file in one that an enabled mod's record lists and the game no longer has is
 * moved back. A file no enabled mod lists is a copy of a file that was replaced, and so is one whose
 * place in the game holds the mod's file (as recorded) or the same bytes: those are removed with the
 * folder. A folder with anything else in it is kept: it may hold the only copy of a mod's file. Nothing
 * is removed while the manifest cannot be read, since it is what says which files are wanted.
 */
export async function sweepStashes(ctx: GameContext): Promise<void> {
    const base = join(ctx.root, MOD_BACKUP_DIR);
    const names = (await readdir(base).catch(() => [] as string[])).filter((name) => name.startsWith('.stash-'));
    if (names.length === 0) return;
    const manifest = await readManifest(ctx.root, ctx.layout, ctx.logger, undefined, ctx.reportProblem);
    if ((await manifestFileState(ctx.root)) !== 'ok') {
        ctx.logger.warn(`kept ${names.length} leftover folder(s) in ${MOD_BACKUP_DIR}: the mod list cannot be read in full`);
        return;
    }
    const wanted = new Map<string, FileRecord>();
    for (const record of manifest.mods) {
        if (record.enabled) for (const file of record.files) wanted.set(file.path.toLowerCase(), file);
    }
    for (const name of names) {
        const dir = join(base, name);
        let keep = false;
        for (const item of await walkTree(dir, { follow: false, skipErrors: true })) {
            const file = item.info.isFile() ? wanted.get(item.rel.toLowerCase()) : undefined;
            if (file === undefined) continue;
            const dest = file.path;
            try {
                const abs = resolveInside(ctx.root, dest);
                if (await lstatOrNull(abs)) {
                    const installed = file.size !== null && file.sha1 !== null && (await hasSum(abs, { size: file.size, sha1: file.sha1 }));
                    if (!installed && !(await sameContent(item.abs, abs))) {
                        ctx.logger.warn(`kept ${dir}: its copy of ${dest} is not the file in the game`);
                        keep = true;
                    }
                    continue;
                }
                await mkdirInside(ctx.root, dirname(abs));
                await moveFile(item.abs, abs);
                ctx.logger.warn(`moved ${dest} back into the game from a leftover folder`);
            } catch (error) {
                ctx.logger.error(`could not move ${dest} back from ${dir}`, error);
                keep = true;
            }
        }
        if (!keep) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
    await pruneEmptyDirs(base, ctx.root, ctx.protectedDirs);
}
