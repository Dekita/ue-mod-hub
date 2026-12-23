/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/relocate.ts
*
* Takes the mods the app installed to where UE4SS loads them from, after UE4SS changed its folder
* layout.
*
* UE4SS keeps its mods in `<binaries>/Mods` (everything beside the exe) or, from 3.1 on, in
* `<binaries>/ue4ss/Mods`. An update across that change (by the app or by hand) leaves the mods the
* app installed in the folder of the other layout, where they no longer load. Here their files are
* moved to the same place under the folder in use, and their records with them.
*
* There is no journal for this: every step can be repeated from the manifest and what is on disk.
*  - A file is only ever renamed to a path that nothing is at. Nothing is overwritten, and nothing is
*    deleted but a copy of a file that is also at its new place, once the manifest is saved.
*  - The manifest is saved once, after the moves. Cut short before that, it still names the old
*    paths: the next run finds those files gone from there, and takes the records to where they went.
*  - A record's path is only moved to the new folder when its file is there or nowhere. Whether a
*    file is still the mod's is judged later as it always is, by its recorded size and hash. A record
*    without them (imported from the old app) has nothing to judge by: when its file is gone from the
*    old folder and something is at the new path, the record stays where it is and the file is named
*    to the user, rather than have a later uninstall delete a file on the strength of its name.
* So a run that was cut short at any step, or one that could not move every file, is finished by the
* next one, and a run with nothing left to do changes nothing.
*
*/
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { AppError } from '@shared/errors';
import { isFile } from '../base/fs';
import { assertRealInside, lstatOrNull, mkdirInside, moveFile, pruneEmptyDirs, resolveInside, unlinkIfExists } from './fsutil';
import { journalPath, sameContent } from './journal';
import { parkAside } from './moves';
import type { GameContext } from './placement';
import { manifestFileState, readManifest, writeManifest } from './store/manifest';
import type { BackupRecord, FileRecord, Manifest, ModRecord } from './store/manifest';

/** UE4SS's own binary: where it is says which layout is in use (see buildGamePaths). */
const UE4SS_CORE = 'UE4SS.dll';
/** The folder UE4SS 3.1 and later keep everything but the proxy in. */
const UE4SS_NESTED = 'ue4ss';

/** The two UE4SS mod folders of a game, relative to the game root (forward slashes). */
export interface LoaderFolders {
    /** Where the installed UE4SS loads mods from. */
    current: string;
    /** The mod folder of the other layout. */
    stale: string;
}

/** A file that was left where it is. */
export interface SkippedFile {
    key: string;
    name: string;
    /** Where the record says it is (relative to the game root). */
    path: string;
    /** Why (a sentence for the user). */
    reason: string;
}

export interface Relocation {
    /** The manifest was saved with new paths. */
    changed: boolean;
    /** Files moved to the folder in use. */
    moved: number;
    /** Files still recorded in the other folder: they are tried again the next time. */
    skipped: SkippedFile[];
}

const NOTHING: Relocation = { changed: false, moved: 0, skipped: [] };

/**
 * The mod folder UE4SS uses in this game and the one of the other layout. Null when the game's
 * layout names neither (nothing here knows what to move then).
 */
export function loaderFolders(ctx: GameContext): LoaderFolders | null {
    const flat = `${ctx.layout.platformBinaries}/Mods`;
    const nested = `${ctx.layout.platformBinaries}/${UE4SS_NESTED}/Mods`;
    const current = ctx.layout.dirs.ue4ssMods;
    if (current.toLowerCase() === flat.toLowerCase()) return { current, stale: nested };
    if (current.toLowerCase() === nested.toLowerCase()) return { current, stale: flat };
    return null;
}

/** `path` with the folder `from` it is under replaced by `to`; null when it is not under `from`. */
function moveUnder(path: string, from: string, to: string): string | null {
    if (!path.toLowerCase().startsWith(`${from.toLowerCase()}/`)) return null;
    return `${to}${path.slice(from.length)}`;
}

const usesFolder = (record: ModRecord, folder: string): boolean =>
    record.files.some((file) => moveUnder(file.path, folder, folder) !== null) || record.backups.some((backup) => moveUnder(backup.path, folder, folder) !== null);

/**
 * The folders to move between when a record of `manifest` names a file in the mod folder UE4SS does
 * not use, else null. Null too when UE4SS is not installed: the layout a game reports without it is
 * a default, not a place anything loads from.
 */
export async function staleFolders(ctx: GameContext, manifest: Manifest): Promise<LoaderFolders | null> {
    const folders = loaderFolders(ctx);
    if (!folders || !manifest.mods.some((record) => usesFolder(record, folders.stale))) return null;
    return (await isFile(join(ctx.game.paths.ue4ssRoot, UE4SS_CORE))) ? folders : null;
}

/** What a run does besides rewriting records, kept for after the manifest is saved. */
interface Leftovers {
    /** Copies of files that are also at their new place (absolute). */
    spares: string[];
    /** Folders files left, with the folder pruning stops at (absolute). */
    emptied: { dir: string; stopAt: string }[];
}

/**
 * Takes one file of a record to its new path. `base` is the folder its files are in: the game root
 * for a mod that is on, its park folder for one that is off. Returns null when the record can name
 * the new path, else why not. `sums` is false for a record without size and hash (see the header).
 */
async function moveOne(ctx: GameContext, base: string, inGame: boolean, from: string, to: string, sums: boolean, left: Leftovers, counts: { moved: number }): Promise<string | null> {
    try {
        const source = inGame ? resolveInside(ctx.root, from) : join(base, ...from.split('/'));
        const target = inGame ? resolveInside(ctx.root, to) : join(base, ...to.split('/'));
        // Not there: moved by a run that was cut short, moved by hand, or deleted. Nothing to move either way.
        if (!(await lstatOrNull(source))?.isFile()) {
            if (!sums && (await lstatOrNull(target))) return `It is no longer in ${dirname(from)}, and nothing recorded about it says whether the file at ${to} is this mod's`;
            left.emptied.push({ dir: dirname(source), stopAt: base });
            return null;
        }
        if (await lstatOrNull(target)) {
            // The same bytes are already there: the one left behind is a spare copy.
            if (!(await sameContent(source, target))) return `A different file is already at ${to}`;
            left.spares.push(source);
            left.emptied.push({ dir: dirname(source), stopAt: base });
            return null;
        }
        if (inGame) {
            await assertRealInside(ctx.root, dirname(source));
            await mkdirInside(ctx.root, dirname(target));
        } else {
            await mkdir(dirname(target), { recursive: true });
        }
        await moveFile(source, target);
        counts.moved++;
        left.emptied.push({ dir: dirname(source), stopAt: base });
        return null;
    } catch (error) {
        ctx.logger.warn(`could not move ${from} to ${to}`, error);
        return `It could not be moved to ${to} (${AppError.from(error).message})`;
    }
}

/**
 * Moves the mods recorded in the mod folder UE4SS does not use to the one it does (the caller holds
 * the game's lock, and no mod operation is unfinished). Does nothing when UE4SS is not installed,
 * when no record names that folder, or when the manifest cannot be read in full.
 *
 * A mod that is on has its files moved; one that is off has them moved inside its park folder, which
 * mirrors the game's folders, so turning it on puts them in the folder in use. A file whose new
 * place holds something else stays where it is, with its record, and is named in `skipped`. Backups
 * follow the file they are of: the original comes back at the new path (the copy itself stays where
 * its record says it is kept).
 *
 * Throws IO when files were moved and the manifest could not be saved: the next mod operation on the
 * game must not start from records that name the old paths (the next run puts them right first).
 */
export async function relocateLoaderMods(ctx: GameContext): Promise<Relocation> {
    if (!loaderFolders(ctx)) return NOTHING;
    if (!(await isFile(join(ctx.game.paths.ue4ssRoot, UE4SS_CORE)))) return NOTHING;
    // An operation that could not be settled yet has the say over where its mod's files are.
    if (await lstatOrNull(journalPath(ctx.root))) return NOTHING;
    const manifest = await readManifest(ctx.root, ctx.layout, ctx.logger, undefined, ctx.reportProblem);
    const folders = await staleFolders(ctx, manifest);
    if (!folders) return NOTHING;
    if ((await manifestFileState(ctx.root)) === 'damaged') {
        ctx.logger.warn(`mods recorded in ${folders.stale} were not moved to ${folders.current}: the mod list cannot be read in full`);
        return NOTHING;
    }

    // Which mod that is on has each path in the game, kept up to date as records are rewritten.
    const claimed = new Map<string, string>();
    for (const record of manifest.mods) {
        if (record.enabled) for (const file of record.files) claimed.set(file.path.toLowerCase(), record.key);
    }
    const left: Leftovers = { spares: [], emptied: [] };
    const counts = { moved: 0 };
    const skipped: SkippedFile[] = [];
    let rewritten = 0;

    const mods: ModRecord[] = [];
    for (const record of manifest.mods) {
        if (!usesFolder(record, folders.stale)) {
            mods.push(record);
            continue;
        }
        // A mod that is off and not parked has no files anywhere: only its record moves.
        const base = record.enabled ? ctx.root : record.parked ? parkAside(ctx, record.key).abs : null;
        const stayed = new Set<string>();
        const files: FileRecord[] = [];
        for (const file of record.files) {
            const to = moveUnder(file.path, folders.stale, folders.current);
            if (to === null) {
                files.push(file);
                continue;
            }
            let reason: string | null = null;
            if (record.enabled && claimed.has(to.toLowerCase())) reason = `Another installed mod already has ${to}`;
            else if (base !== null) reason = await moveOne(ctx, base, record.enabled, file.path, to, file.size !== null && file.sha1 !== null, left, counts);
            if (reason !== null) {
                skipped.push({ key: record.key, name: record.name, path: file.path, reason });
                stayed.add(file.path.toLowerCase());
                files.push(file);
                continue;
            }
            if (record.enabled) {
                claimed.delete(file.path.toLowerCase());
                claimed.set(to.toLowerCase(), record.key);
            }
            files.push({ ...file, path: to });
            rewritten++;
        }
        const backups = record.backups.map((backup): BackupRecord => {
            const to = moveUnder(backup.path, folders.stale, folders.current);
            if (to === null || stayed.has(backup.path.toLowerCase())) return backup;
            rewritten++;
            // Whose file it was says where that mod gets it back: the same place.
            const owner = backup.owner ? { ...backup.owner, file: { ...backup.owner.file, path: moveUnder(backup.owner.file.path, folders.stale, folders.current) ?? backup.owner.file.path } } : undefined;
            return { ...backup, path: to, ...(owner ? { owner } : {}) };
        });
        mods.push({ ...record, files, backups });
    }

    if (rewritten > 0) {
        try {
            await writeManifest(ctx.root, { ...manifest, mods });
        } catch (error) {
            throw new AppError('IO', 'Could not save the mod list for this game', { cause: error });
        }
        // Saved: what is left behind is no longer anything a record names.
        for (const spare of left.spares) await unlinkIfExists(spare).catch((error: unknown) => ctx.logger.warn(`could not remove the spare copy ${spare}`, error));
        // Deepest first, so a parent is only checked after its children were pruned.
        const dirs = new Map(left.emptied.map((entry) => [entry.dir, entry.stopAt]));
        for (const dir of [...dirs.keys()].sort((a, b) => b.length - a.length)) await pruneEmptyDirs(dir, dirs.get(dir) ?? ctx.root, ctx.protectedDirs);
        ctx.logger.info(`moved ${counts.moved} file(s) of installed mods from ${folders.stale} to ${folders.current}, where UE4SS loads mods from`);
    }
    if (skipped.length > 0) {
        for (const file of skipped) ctx.logger.warn(`${file.name}: left ${file.path} where it is. ${file.reason}`);
        const names = [...new Set(skipped.map((file) => file.name))].sort();
        ctx.reportProblem?.(
            `UE4SS now loads mods from ${folders.current}. ${skipped.length} file(s) of ${names.join(', ')} could not be moved there from ${folders.stale} and were left where they are (the first: ${skipped[0]?.path}. ${skipped[0]?.reason}). Those mods may not load until they are reinstalled.`,
        );
    }
    return { changed: rewritten > 0, moved: counts.moved, skipped };
}
