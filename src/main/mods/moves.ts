/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/moves.ts
*
* The one way a mod's files are moved in and out of a game with a record of it: "move these files,
* write down what is about to happen, undo on failure".
*
* A mod's files leave the game for one of the app's folders in it (an Aside): the park folder while
* the mod is off, a stash while a new version replaces it. Files enter the game from a staging
* folder (an install) or from an Aside (turning a mod on, putting a version back). A file that is
* in the way goes to the mod's backup folder (placeFiles). Each of these steps is journalled here
* before its first file moves, and nowhere else: installer.ts decides what to move and saves the
* manifest, journal.ts undoes a step that was cut short.
*
*/
import { randomBytes } from 'node:crypto';
import { rm, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { AppError } from '@shared/errors';
import { hashFile, walkTree } from '../base/fs';
import { MOD_BACKUP_DIR } from '../game-files/app-files';
import { dropJournal, planPlacing, putBack, recoverJournal, writeJournal } from './journal';
import type { FileSum, JournalEntry } from './journal';
import { keyFolder, placeFiles, removeFiles } from './placement';
import type { FileMove, GameContext, Placement, Removal } from './placement';
import { writeManifest } from './store/manifest';
import type { BackupRecord, FileRecord, Manifest, ModRecord } from './store/manifest';

/** Where a disabled mod's files wait, inside the app's folder in the game (same drive, so moves are instant). */
export const PARK_DIR = 'disabled';

/** One of the app's folders in the game that holds a mod's files while they are out of the game. */
export interface Aside {
    /** Relative to the game root (forward slashes), as the journal names it. */
    rel: string;
    abs: string;
    /** Removes the folder, and the app's folders above it that became empty. */
    discard(): Promise<void>;
}

/** The folder a disabled mod's files are parked in. */
export function parkAside(ctx: GameContext, key: string): Aside {
    const abs = join(ctx.root, MOD_BACKUP_DIR, PARK_DIR, keyFolder(key));
    return {
        rel: `${MOD_BACKUP_DIR}/${PARK_DIR}/${keyFolder(key)}`,
        abs,
        async discard() {
            await rm(abs, { recursive: true, force: true }).catch(() => undefined);
            await rmdir(join(ctx.root, MOD_BACKUP_DIR, PARK_DIR)).catch(() => undefined);
            await rmdir(join(ctx.root, MOD_BACKUP_DIR)).catch(() => undefined);
        },
    };
}

/** A new folder for the installed version of a mod while another version is installed over it. */
export function stashAside(ctx: GameContext): Aside {
    const name = `.stash-${randomBytes(6).toString('hex')}`;
    const abs = join(ctx.root, MOD_BACKUP_DIR, name);
    return {
        rel: `${MOD_BACKUP_DIR}/${name}`,
        abs,
        async discard() {
            await rm(abs, { recursive: true, force: true }).catch(() => undefined);
            await rmdir(join(ctx.root, MOD_BACKUP_DIR)).catch(() => undefined);
        },
    };
}

/**
 * Before an operation moves its first file: a journal that is still there is settled first, since
 * the operation's own would replace it and with it the only record of where those files are. Mod
 * operations that follow each other under one hold of the game's lock (turning every mod off, applying
 * a mod list) come through here every time. Returns true when there was one. Throws IO when it cannot
 * be settled (the game holds a file): the operation must not start.
 */
export async function settlePending(ctx: GameContext): Promise<boolean> {
    return recoverJournal(ctx);
}

/** What a step is part of: the operation, the mod and its record in the manifest as the operation found it. */
export interface MoveStep {
    op: JournalEntry['op'];
    key: string;
    before: ModRecord | null;
    /** Folders that are no longer needed once the operation is saved (relative to the game root). */
    discard: string[];
}

/**
 * Moves the files of `record` out of the game into `aside` (journalled first) and puts the
 * originals they had replaced back. Files that could not be moved are reported, not undone: the
 * caller decides (see restoreAside).
 */
export async function moveAside(ctx: GameContext, step: MoveStep, record: ModRecord, aside: Aside, keepChanged: boolean | 'replaced'): Promise<Removal> {
    await writeJournal(ctx.root, { ...step, aside: { dir: aside.rel, files: record.files }, placing: null });
    return removeFiles(ctx, record, aside.abs, { keepChanged });
}

function upsert(manifest: Manifest, record: ModRecord): Manifest {
    return { ...manifest, mods: [...manifest.mods.filter((m) => m.key !== record.key), record] };
}

/**
 * Puts `files` that were moved into `aside` back into the game and saves `base` with them added
 * (`manifest` is the one to save it into; `known` are the backups the mod had before, see putBack).
 *
 * When the files cannot all go back they stay in `aside`, the record lists what is actually in the
 * game, and the journal is rewritten to say so: the next operation on the game moves them back
 * first. Never throws: the caller reports the failure that led here.
 */
export async function restoreAside(
    ctx: GameContext,
    op: JournalEntry['op'],
    manifest: Manifest,
    base: ModRecord,
    aside: Aside,
    files: readonly FileRecord[],
    known: readonly BackupRecord[],
): Promise<void> {
    const back = await putBack(ctx, base, aside.abs, files, known);
    try {
        // The journal first: it must never describe the folder as finished with while files are in it.
        // And it says that they are owed to the game (`putBack`): were the manifest not saved after it,
        // the record there would differ from `before` the way the record of a finished operation does.
        if (!back.ok) await writeJournal(ctx.root, { op, key: base.key, before: back.record, aside: { dir: aside.rel, files: [...files] }, placing: null, discard: [], putBack: true });
        await writeManifest(ctx.root, upsert(manifest, back.record));
    } catch (error) {
        // The journal on disk still says where every file is, so the next operation settles it.
        ctx.logger.error('could not save manifest', error);
        return;
    }
    if (!back.ok) return;
    // Emptied, not thrown away: what else is in the folder (see reconcilePark) was never moved out of the game.
    await finishMoves(ctx, [], [aside]);
}

/**
 * Places files into the game (journalled first). From an Aside (`source.aside`) the source holds the
 * only copy, so a failure or a cancel moves every file back into it; from a staging folder the
 * placed files are removed. `stashed` are files of the mod's previous version waiting in an Aside.
 *
 * The journal records the size and hash of every file about to be placed, so undoing a placement
 * that was cut short only ever deletes those files. Files from a staging folder are read for that
 * here (the first half of the progress), and not again while they are placed.
 */
export async function placeJournalled(
    ctx: GameContext,
    step: MoveStep,
    source: { dir: string; aside: Aside | null },
    moves: readonly FileMove[],
    options: { signal?: AbortSignal; onProgress?: (fraction: number) => void; stashed?: { aside: Aside; files: FileRecord[] } | null; known?: readonly FileRecord[] } = {},
): Promise<Placement> {
    let known = options.known;
    let onProgress = options.onProgress;
    if (!source.aside) {
        const read: FileRecord[] = [];
        for (const [index, move] of moves.entries()) {
            if (options.signal?.aborted) throw new AppError('CANCELLED', 'Cancelled');
            try {
                read.push({ path: move.dest, ...(await hashFile(join(source.dir, ...move.src.split('/')), options.signal)) });
            } catch (error) {
                throw error instanceof AppError ? error : new AppError('IO', `Could not install the mod files: ${(error as Error).message}`, { cause: error });
            }
            options.onProgress?.((index + 1) / moves.length / 2);
        }
        known = read;
        onProgress = (fraction) => options.onProgress?.(0.5 + fraction / 2);
    }
    const sums = new Map<string, FileSum>();
    for (const file of known ?? []) if (file.size !== null && file.sha1 !== null) sums.set(file.path.toLowerCase(), { size: file.size, sha1: file.sha1 });
    await writeJournal(ctx.root, {
        ...step,
        aside: options.stashed ? { dir: options.stashed.aside.rel, files: options.stashed.files } : null,
        placing: await planPlacing(ctx, step.key, moves.map((move) => move.dest), source.aside?.rel ?? null, sums),
    });
    return placeFiles(ctx, step.key, source.dir, moves, {
        signal: options.signal,
        onProgress,
        ...(source.aside ? { keepSource: true } : {}),
        ...(known ? { known } : {}),
    });
}

/**
 * The operation is saved in the manifest: removes the folders it no longer needs, then the journal.
 * A folder in `emptied` had its files moved out and is only removed when nothing else is in it.
 * Never throws: the operation has succeeded, and a folder or a journal that could not be removed is
 * seen as left over from a finished operation the next time the game is looked at (see recoverJournal).
 */
export async function finishMoves(ctx: GameContext, done: readonly Aside[] = [], emptied: readonly Aside[] = []): Promise<void> {
    for (const aside of done) await aside.discard().catch((error: unknown) => ctx.logger.warn(`could not remove ${aside.rel}`, error));
    for (const aside of emptied) await discardEmptied(ctx, aside);
    await dropJournal(ctx);
}

/** Removes the folder of `aside` unless a file is still in it: one that was not moved out with the mod's files is nobody's copy to delete. Never throws. */
async function discardEmptied(ctx: GameContext, aside: Aside): Promise<void> {
    const left = (await walkTree(aside.abs, { follow: false, skipErrors: true }).catch(() => [])).filter((item) => !item.info.isDirectory());
    if (left.length > 0) ctx.logger.warn(`kept ${aside.rel}: ${left.length} file(s) in it are not the mod's`);
    else await aside.discard().catch((error: unknown) => ctx.logger.warn(`could not remove ${aside.rel}`, error));
}

/**
 * After a failure that already put everything back: lets the journal confirm that (it finds nothing
 * left to undo and removes itself). If something is still out of place the journal stays, and the
 * next operation on the game deals with it first.
 */
export async function settleMoves(ctx: GameContext): Promise<void> {
    await recoverJournal(ctx).catch((error: unknown) => ctx.logger.error('an unfinished mod change is left for the next attempt', error));
}
