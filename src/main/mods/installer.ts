/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/installer.ts
* 
* Runs install, uninstall, enable and disable on one game as transactions over the mod manifest.
* 
* Install / uninstall / enable / disable on one game, as transactions over the manifest.
* Callers hold the game's lock. The manifest is written last on install and after every
* removal step, so it always describes what is on disk. An operation that moves a mod's only copy
* of its files (install over an installed version, enable, disable) goes through moves.ts, which
* journals it first, so one that is cut short is undone before the next operation on the game.
* 
*/
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { AppError } from '@shared/errors';
import type { ArchiveEntry, InstallTarget, JobQuestion } from '@shared/types';
import type { ArchiveService } from '../core';
import { normalizeEntries } from '../archive/entry-path';
import type { RawEntry } from '../archive/entry-path';
import { readManifest, writeManifest } from './store/manifest';
import type { BackupRecord, FileRecord, Manifest, ModRecord } from './store/manifest';
import { lstatOrNull, mkdirInside, moveFile, pruneEmptyDirs, resolveInside, unlinkIfExists } from './fsutil';
import { NO_FACTS, scanFacts } from './plan/facts';
import { assertNoConflicts, fileOwners, removeFiles } from './placement';
import type { GameContext, KeptFile, Placement } from './placement';
import { placementGroups } from '@shared/placement-groups';
import { checkRequirements, missingRequirementLines } from './plan/requirements';
import { planInstall } from './plan/planner';
import type { InstallPlan } from './plan/planner';
import { isFile, walkTree } from '../base/fs';
import { managedFiles } from './plan/loader-files';
import type { ManagedFile } from './plan/loader-files';
import { hasSum, sameContent, undoJournalledPlacing } from './journal';
import { finishMoves, moveAside, parkAside, placeJournalled, restoreAside, settleMoves, settlePending, stashAside } from './moves';
import type { Aside } from './moves';

export { PARK_DIR } from './moves';

export interface InstallerDeps {
    archives: ArchiveService;
    /** Scratch folder for staging extractions. */
    tempDir: string;
}

export interface StepProgress {
    signal?: AbortSignal;
    /** fraction 0..1 of the install step, with a short label. */
    onProgress?: (fraction: number, detail: string) => void;
    log?: (text: string, level?: 'info' | 'warn') => void;
    /** Something the user is shown once the install finishes (also logged). */
    notice?: (text: string) => void;
    /** Asks the user to pick one of the choices (a dialog); without it the defaults apply. */
    ask?: (question: Omit<JobQuestion, 'id'>) => Promise<string>;
}

/** What gets recorded about a mod besides its files. */
export type ModMetadata = Pick<ModRecord, 'key' | 'source' | 'name' | 'version' | 'nexus' | 'archive' | 'pictureUrl' | 'summary'> & {
    /** Target the user asked for; 'auto' is re-resolved from the archive on every install. */
    requestedTarget: InstallTarget;
    /** Install over files the hub already manages (another mod's, a mod loader's). The choice offered first when the user is asked. */
    overwriteManaged?: boolean;
    /** The user already chose (the local install dialog): don't ask again. */
    managedChoiceMade?: boolean;
};

export interface StagedArchive {
    dir: string;
    entries: ArchiveEntry[];
    cleanup(): Promise<void>;
}

async function walk(root: string): Promise<RawEntry[]> {
    return (await walkTree(root)).map(({ rel, info }) =>
        info.isDirectory() ? { path: `${rel}/`, isDirectory: true, sizeBytes: 0 } : { path: rel, isDirectory: false, sizeBytes: info.size },
    );
}

/** Extracts the archive into a fresh staging folder and lists what came out; `extensions` limits it to files of those types (lower-case, no dot). */
export async function stageArchive(
    deps: InstallerDeps,
    archivePath: string,
    progress: StepProgress = {},
    extensions?: readonly string[],
): Promise<StagedArchive> {
    await mkdir(deps.tempDir, { recursive: true });
    const dir = await mkdtemp(join(deps.tempDir, 'stage-'));
    const cleanup = (): Promise<void> => rm(dir, { recursive: true, force: true }).catch(() => undefined);
    try {
        await deps.archives.extract(archivePath, dir, {
            signal: progress.signal,
            onProgress: (fraction) => progress.onProgress?.(fraction, 'Extracting'),
            extensions,
        });
        return { dir, entries: normalizeEntries(await walk(dir)), cleanup };
    } catch (error) {
        await cleanup();
        throw error;
    }
}

export async function planStaged(staged: StagedArchive, ctx: GameContext, target: InstallTarget, modName: string, signal?: AbortSignal): Promise<InstallPlan> {
    const hints = target === 'auto' ? await scanFacts(staged.dir, staged.entries, signal) : NO_FACTS;
    return planInstall({ entries: staged.entries, layout: ctx.layout, rules: ctx.rules, target, modName, hints });
}

export async function loadManifest(ctx: GameContext): Promise<Manifest> {
    return readManifest(ctx.root, ctx.layout, ctx.logger, undefined, ctx.reportProblem);
}

function upsert(manifest: Manifest, record: ModRecord): Manifest {
    const mods = manifest.mods.filter((m) => m.key !== record.key);
    return { ...manifest, mods: [...mods, record] };
}

function without(manifest: Manifest, key: string): Manifest {
    return { ...manifest, mods: manifest.mods.filter((m) => m.key !== key) };
}

type Owner = NonNullable<BackupRecord['owner']>;

/**
 * For a mod installed over files of other mods: those mods (only ones that are on; a disabled mod's
 * files are not in the game) give the files at `dests` up. Returns the narrowed manifest and who
 * owned what, so the new mod's backups can say whose file each one is. Nothing is written here: the
 * caller saves the result together with the new mod's record, once the files are in place.
 */
export function takeOver(manifest: Manifest, key: string, dests: Iterable<string>): { manifest: Manifest; owners: Map<string, Owner> } {
    const taken = new Set([...dests].map((dest) => dest.toLowerCase()));
    const owners = new Map<string, Owner>();
    if (taken.size === 0) return { manifest, owners };
    const mods = manifest.mods.map((record) => {
        if (record.key === key || !record.enabled) return record;
        const theirs = record.files.filter((file) => taken.has(file.path.toLowerCase()));
        if (theirs.length === 0) return record;
        for (const file of theirs) owners.set(file.path.toLowerCase(), { key: record.key, file });
        return { ...record, files: record.files.filter((file) => !taken.has(file.path.toLowerCase())) };
    });
    return { manifest: { ...manifest, mods }, owners };
}

/**
 * After backups were put back in the game (their mod was removed, disabled or replaced): a file that
 * mod had taken over from another mod is that mod's again, when it is still installed and on.
 * `except` are paths about to be taken over again (lower case).
 */
export function handBack(manifest: Manifest, restored: readonly BackupRecord[], except: ReadonlySet<string> = new Set()): Manifest {
    const returned = new Map<string, FileRecord[]>();
    for (const backup of restored) {
        if (!backup.owner || except.has(backup.path.toLowerCase())) continue;
        returned.set(backup.owner.key, [...(returned.get(backup.owner.key) ?? []), backup.owner.file]);
    }
    if (returned.size === 0) return manifest;
    const mods = manifest.mods.map((record) => {
        const files = returned.get(record.key);
        if (!files || !record.enabled) return record;
        const listed = new Set(record.files.map((file) => file.path.toLowerCase()));
        return { ...record, files: [...record.files, ...files.filter((file) => !listed.has(file.path.toLowerCase()))] };
    });
    return { ...manifest, mods };
}

/** `backups` with the note of whose file each one is, where `owners` knows (lower-case path → owner). */
function withOwners(backups: readonly BackupRecord[], owners: ReadonlyMap<string, Owner>): BackupRecord[] {
    return backups.map((backup) => {
        const owner = owners.get(backup.path.toLowerCase());
        return owner ? { ...backup, owner } : backup;
    });
}

/**
 * Of the backups a removal could not put back: `covered` are those whose place in the game holds a
 * file of another mod that is on (it was installed over this mod's file, see takeOver). That is not
 * a failure. The original stays in the mod's record, also while the mod is off, until that other mod
 * leaves (see settleOwnedBackups) or this one is uninstalled (see releaseTakenOver). `stuck` are the
 * rest: something is in the way that nothing accounts for.
 */
function splitCovered(manifest: Manifest, key: string, remaining: readonly BackupRecord[]): { covered: BackupRecord[]; stuck: BackupRecord[] } {
    const owners = fileOwners(manifest.mods, key);
    const covered = remaining.filter((backup) => owners.has(backup.path.toLowerCase()));
    return { covered, stuck: remaining.filter((backup) => !covered.includes(backup)) };
}

export function parkDir(ctx: GameContext, key: string): string {
    return parkAside(ctx, key).abs;
}

/** True when every file of a parked mod is still in its park folder. */
export async function parkComplete(ctx: GameContext, record: ModRecord): Promise<boolean> {
    if (!record.parked) return false;
    const dir = parkDir(ctx, record.key);
    const present = await Promise.all(record.files.map((f) => isFile(join(dir, ...f.path.split('/')))));
    return present.every(Boolean);
}

/**
 * Turns a parked mod back on by moving its files from the park folder into the game (caller holds
 * the lock). Throws FILE_CONFLICT when another enabled mod has since taken one of its paths.
 */
export async function unparkMod(ctx: GameContext, record: ModRecord, progress: StepProgress = {}): Promise<ModRecord> {
    const settled = await settlePending(ctx);
    const manifest = await loadManifest(ctx);
    if (settled) {
        // Settling may have been about this mod: the caller's record is from before it.
        const current = manifest.mods.find((m) => m.key === record.key);
        if (!current) throw new AppError('MOD_NOT_FOUND', 'That mod is not installed');
        if (current.enabled) return current;
        record = current;
    }
    // A mod the user installed over other mods' files takes them over again; saved with its record below.
    const taking = record.overwriteManaged ? takeOver(manifest, record.key, record.files.map((f) => f.path)) : { manifest, owners: new Map<string, Owner>() };
    assertNoConflicts(taking.manifest.mods, record.files.map((f) => f.path), record.key);
    const park = parkAside(ctx, record.key);
    const { parked: _parked, ...rest } = record;
    let next: ModRecord;
    try {
        // The park folder holds the only copy: a failure or a cancel moves every file back into it.
        const placement = await placeJournalled(
            ctx,
            { op: 'enable', key: record.key, before: manifest.mods.find((m) => m.key === record.key) ?? null, discard: [park.rel] },
            { dir: park.abs, aside: park },
            record.files.map((f) => ({ src: f.path, dest: f.path })),
            { signal: progress.signal, onProgress: (fraction) => progress.onProgress?.(fraction, 'Moving files'), known: record.files },
        );
        // Originals it kept while it was off (another mod's file is at their place) are still its to keep.
        next = { ...rest, enabled: true, files: placement.files, backups: [...withOwners(placement.backups, taking.owners), ...record.backups] };
        try {
            await writeManifest(ctx.root, upsert(taking.manifest, next));
        } catch (error) {
            await placement.rollback();
            throw new AppError('IO', 'Could not save the mod list for this game', { cause: error });
        }
    } catch (error) {
        // Still parked, as the manifest says.
        await settleMoves(ctx);
        throw error;
    }
    // Saved. The park folder goes unless something else is still in it (see reconcilePark).
    await finishMoves(ctx, [], [park]);
    return next;
}

// ───────────────────────────── install ─────────────────────────────
// Three concerns, in this order: what the user chooses (the question), what that choice does to the
// plan and the manifest (resolveManaged, no I/O), and the transaction on disk (commitInstall).

/** A staged archive planned against the game as it is now: nothing has been asked or changed yet. */
export interface PreparedInstall {
    plan: InstallPlan;
    /** What is on disk, and what every failure goes back to. */
    original: Manifest;
    /**
     * Planned files the hub already manages (another mod's, or a mod loader's, e.g. a mod that bundles
     * its own UE4SS): left alone by default; the user can choose to install over them.
     */
    managed: ManagedFile[];
}

export async function prepareInstall(ctx: GameContext, staged: StagedArchive, meta: ModMetadata, signal?: AbortSignal): Promise<PreparedInstall> {
    await settlePending(ctx);
    const plan = await planStaged(staged, ctx, meta.requestedTarget, meta.name, signal);
    let original = await loadManifest(ctx);
    // The installed version is about to leave the game: copies it keeps for mods that are off go to
    // them first, as when it is turned off or uninstalled. True whatever becomes of the install.
    const installed = original.mods.find((m) => m.key === meta.key && m.enabled);
    if (installed) ({ manifest: original } = await settleOwnedBackups(ctx, original, installed));
    const managed = await managedFiles(ctx.root, plan.files.map((f) => f.dest), original.mods, meta.key);
    return { plan, original, managed };
}

const ownerNamesOf = (managed: readonly ManagedFile[]): string => [...new Set(managed.map((f) => f.owner))].join(', ');

/** The question put to the user when a mod would replace files the hub manages. */
export function managedQuestion(meta: ModMetadata, managed: readonly ManagedFile[]): Omit<JobQuestion, 'id'> {
    const ownerNames = ownerNamesOf(managed);
    const shown = managed.slice(0, 12).map((f) => `${f.dest}  (${f.owner})`);
    if (managed.length > shown.length) shown.push(`and ${managed.length - shown.length} more`);
    return {
        title: `${meta.name} would replace files the hub manages`,
        body: managed.length === 1 ? `One of its files is already installed by ${ownerNames}.` : `${managed.length} of its files are already installed by ${ownerNames}.`,
        details: shown,
        choices: [
            { id: 'skip', label: 'Skip Them', detail: 'Keep theirs. The mod is installed without these files.' },
            { id: 'overwrite', label: 'Install Over Them', detail: 'Use the mod’s copies. Theirs come back when this mod is uninstalled.' },
            { id: MANAGED_CANCEL, label: 'Cancel Install' },
        ],
        defaultChoice: meta.overwriteManaged === true ? 'overwrite' : 'skip',
    };
}

/** True when the user has to be asked: there are managed files, nobody chose yet, and there is someone to ask. */
const mustAsk = (meta: ModMetadata, managed: readonly ManagedFile[], progress: StepProgress): boolean => managed.length > 0 && !meta.managedChoiceMade && !!progress.ask;

/** The question's choice that ends the install. */
export const MANAGED_CANCEL = 'cancel';

/** A choice of the question as "install over them" (true) or "skip them"; "cancel" ends the install. */
function overwriteChoice(choice: string): boolean {
    if (choice === MANAGED_CANCEL) throw new AppError('CANCELLED', 'Install cancelled');
    return choice === 'overwrite';
}

/** Identifies what a question was about, so an answer is only used for the files the user was shown. */
const managedSignature = (managed: readonly ManagedFile[]): string =>
    managed
        .map((f) => `${f.dest.toLowerCase()}|${f.owner}`)
        .sort()
        .join('\n');

/** An install with the user's choice applied: what to place and what to save, nothing done yet. */
interface ResolvedInstall {
    plan: InstallPlan;
    /** Saved once the files are in place: nothing about other mods is written before that. */
    manifest: Manifest;
    /** Whose file each taken-over path was (lower-case path). */
    owners: Map<string, Owner>;
    overwrite: boolean;
    /** Shown once the install is done: they describe what it did. */
    notices: string[];
}

/** What the choice about managed files does to the plan and the manifest. Touches nothing on disk. */
export function resolveManaged(prepared: PreparedInstall, meta: ModMetadata, overwrite: boolean): ResolvedInstall {
    const { managed, original } = prepared;
    if (managed.length === 0) return { plan: prepared.plan, manifest: original, owners: new Map(), overwrite, notices: [] };
    const ownerNames = ownerNamesOf(managed);
    if (overwrite) {
        // The other mods give those files up; the new mod backs them up, so uninstalling it puts them
        // back (and they are those mods' again). Saved with this mod's record, not before.
        const taking = takeOver(original, meta.key, managed.filter((f) => f.loader === null).map((f) => f.dest));
        const notice = `${meta.name} replaced ${managed.length} file(s) that ${ownerNames} installed. They come back when ${meta.name} is uninstalled.`;
        return { plan: prepared.plan, manifest: taking.manifest, owners: taking.owners, overwrite, notices: [notice] };
    }
    const skip = new Set(managed.map((f) => f.dest.toLowerCase()));
    if (prepared.plan.files.every((f) => skip.has(f.dest.toLowerCase()))) {
        throw new AppError('FILE_CONFLICT', `Every file of this mod is already installed by ${ownerNames}. Turn off "Skip files the hub already manages" to install it over them.`);
    }
    const plan = { ...prepared.plan, files: prepared.plan.files.filter((f) => !skip.has(f.dest.toLowerCase())) };
    return { plan, manifest: original, owners: new Map(), overwrite, notices: [`${meta.name} skipped ${managed.length} file(s) that ${ownerNames} already installed, and kept theirs.`] };
}

/** The installed version of the mod, moved out of the way while the new one goes in. */
interface StashedVersion {
    aside: Aside;
    /** The previous record as it was. */
    previous: ModRecord;
    /** The previous record with only the files that are in the stash. */
    stashed: ModRecord;
    /** Files of the previous version left where they are, with the backups that go with them. */
    keptFiles: FileRecord[];
    keptBackups: BackupRecord[];
    /** Originals it keeps that stayed in its backup folder: another mod's file is at their place (see splitCovered). */
    covered: BackupRecord[];
}

/**
 * Moves the enabled install of the mod aside. Returns it with `manifest` and `owners` updated for
 * what came back into the game. When it cannot all be moved, everything is put back and IO is thrown.
 */
async function stashPrevious(
    ctx: GameContext,
    previous: ModRecord,
    before: ModRecord | null,
    resolved: ResolvedInstall,
    original: Manifest,
    progress: StepProgress,
): Promise<{ version: StashedVersion; manifest: Manifest }> {
    const aside = stashAside(ctx);
    // A file that replaced one of the game's and changed since is the game's again (a game update
    // rewrote it): it stays, as on uninstall, and the older original stays in the backup folder.
    const removal = await moveAside(ctx, { op: 'install', key: previous.key, before, discard: [aside.rel, parkAside(ctx, previous.key).rel] }, previous, aside, 'replaced');
    const keptPaths = new Set(removal.kept.map((k) => k.path.toLowerCase()));
    // Judged by the manifest on disk: a path this install takes over from the mod covering it is still covered now.
    const { covered, stuck } = splitCovered(original, previous.key, removal.remainingBackups);
    const version: StashedVersion = {
        aside,
        previous,
        stashed: { ...previous, files: removal.stashed, backups: [] },
        keptFiles: previous.files.filter((f) => keptPaths.has(f.path.toLowerCase())),
        keptBackups: previous.backups.filter((b) => keptPaths.has(b.path.toLowerCase())),
        covered,
    };
    if (removal.remainingFiles.length > 0 || stuck.length > 0) {
        await restoreStashed(ctx, original, version, removal.remainingFiles, stuck);
        throw new AppError('IO', `Could not remove the installed version of "${previous.name}" (files may be in use by the game).`);
    }
    for (const file of removal.kept) {
        ctx.logger.warn(`${previous.name}: kept ${file.path}. ${file.reason}`);
        progress.log?.(`Kept ${file.path}: it changed since ${previous.name} installed it, so it is treated as the game's file`, 'warn');
    }
    if (removal.kept.length > 0) {
        resolved.notices.push(`${removal.kept.length} file(s) changed since ${previous.name} installed them (a game update?) and were kept as the game's files rather than replaced by older copies.`);
    }
    // Files the previous version had taken over from another mod and this one no longer replaces are that mod's again.
    const replaced = new Set(resolved.plan.files.map((f) => f.dest.toLowerCase()));
    for (const backup of previous.backups) {
        if (backup.owner && replaced.has(backup.path.toLowerCase()) && !resolved.owners.has(backup.path.toLowerCase())) resolved.owners.set(backup.path.toLowerCase(), backup.owner);
    }
    return { version, manifest: handBack(resolved.manifest, removal.restoredBackups, replaced) };
}

/** Puts a stashed previous install back (`manifest` is the one from before the install began). */
async function restoreStashed(ctx: GameContext, manifest: Manifest, version: StashedVersion, remainingFiles: readonly FileRecord[] = [], remainingBackups: readonly BackupRecord[] = []): Promise<void> {
    const base: ModRecord = { ...version.stashed, files: [...remainingFiles, ...version.keptFiles], backups: [...remainingBackups, ...version.keptBackups, ...version.covered] };
    await restoreAside(ctx, 'install', manifest, base, version.aside, version.stashed.files, version.previous.backups);
}

/**
 * What becomes of the originals a mod keeps under another mod's file (`heldOver`, see splitCovered)
 * when a new install of it is saved. One whose path the install left alone stays in its record
 * (`kept`). One whose path it took over from the mod that covered it (`owners`) goes to that mod, in
 * place of the copy of this mod's old file it kept there (`spare`, removed once saved): that mod's
 * file is now the one under this mod's, and the original is what comes back when both are gone. Only
 * records change here; the original stays in the file it is in.
 */
function passOriginals(manifest: Manifest, record: ModRecord, heldOver: readonly BackupRecord[], owners: ReadonlyMap<string, Owner>): { manifest: Manifest; kept: BackupRecord[]; spare: string[] } {
    const placed = new Set(record.files.map((f) => f.path.toLowerCase()));
    const kept: BackupRecord[] = [];
    const spare: string[] = [];
    let next = manifest;
    for (const backup of heldOver) {
        const path = backup.path.toLowerCase();
        const other = placed.has(path) ? next.mods.find((m) => m.key === owners.get(path)?.key) : undefined;
        const theirs = other?.backups.find((b) => b.path.toLowerCase() === path && b.owner?.key === record.key);
        if (!other || !theirs) {
            kept.push(backup);
            continue;
        }
        next = replaced(next, { ...other, backups: other.backups.map((b) => (b === theirs ? backup : b)) });
        if (theirs.backupPath !== backup.backupPath) spare.push(theirs.backupPath);
    }
    return { manifest: next, kept, spare };
}

/**
 * The transaction: an existing enabled install with the same key is moved aside first, the new files
 * are placed, and the manifest is saved once, with this mod's record and what the other mods gave up
 * or got back. Any failure puts everything back as `prepared.original` describes it.
 */
async function commitInstall(ctx: GameContext, staged: StagedArchive, meta: ModMetadata, prepared: PreparedInstall, resolved: ResolvedInstall, progress: StepProgress): Promise<ModRecord> {
    const { plan } = resolved;
    if (plan.files.length === 0) {
        throw new AppError('ARCHIVE_INVALID', 'The archive does not contain any files this app knows how to install. Try choosing the install location manually.');
    }
    for (const skipped of plan.skipped) progress.log?.(`Skipped ${skipped.path}: ${skipped.reason}`);
    for (const group of placementGroups(plan.files)) {
        progress.log?.(`${group.count} file(s) into ${group.folder || 'the game folder'} (rule ${group.rule})`);
    }
    for (const line of missingRequirementLines(await checkRequirements(ctx, plan))) progress.log?.(line, 'warn');

    let manifest = resolved.manifest;
    assertNoConflicts(manifest.mods, plan.files.map((f) => f.dest), meta.key);
    const previous = manifest.mods.find((m) => m.key === meta.key && m.enabled) ?? null;
    // Re-enabling or repairing the same archive keeps the build it was first installed on.
    const sameArchive = manifest.mods.find((m) => m.key === meta.key && !!m.archive && m.archive.ref === meta.archive?.ref);
    const gameBuild = sameArchive?.gameBuild ?? ctx.game.buildId ?? null;
    // What the journal starts from: this mod's record as the manifest has it now.
    const before = manifest.mods.find((m) => m.key === meta.key) ?? null;
    const park = parkAside(ctx, meta.key);

    let version: StashedVersion | null = null;
    if (previous) ({ version, manifest } = await stashPrevious(ctx, previous, before, resolved, prepared.original, progress));

    // Originals this mod keeps while another mod's file is at their place: from the version just moved
    // aside, or from its record while it was off.
    const heldOver = version ? version.covered : before && !before.enabled ? before.backups : [];
    let placement: Placement;
    let record: ModRecord;
    let spare: string[] = [];
    try {
        placement = await placeJournalled(
            ctx,
            { op: 'install', key: meta.key, before, discard: [...(version ? [version.aside.rel] : []), park.rel] },
            { dir: staged.dir, aside: null },
            plan.files.map((f) => ({ src: f.archivePath, dest: f.dest })),
            {
                signal: progress.signal,
                onProgress: (fraction) => progress.onProgress?.(fraction, 'Copying files'),
                stashed: version ? { aside: version.aside, files: version.previous.files } : null,
            },
        );
        record = {
            key: meta.key,
            source: meta.source,
            name: meta.name.slice(0, 200),
            version: meta.version.slice(0, 100),
            enabled: true,
            target: plan.target,
            requestedTarget: meta.requestedTarget,
            ...(resolved.overwrite ? { overwriteManaged: true } : {}),
            nexus: meta.nexus,
            archive: meta.archive,
            installedAt: new Date().toISOString(),
            gameBuild,
            pictureUrl: meta.pictureUrl && meta.pictureUrl.length <= 2048 && meta.pictureUrl.startsWith('https://') ? meta.pictureUrl : null,
            summary: meta.summary?.slice(0, 4000) ?? null,
            files: placement.files,
            backups: withOwners(placement.backups, resolved.owners),
        };
        const passed = passOriginals(manifest, record, heldOver, resolved.owners);
        record = { ...record, backups: [...record.backups, ...passed.kept] };
        spare = passed.spare;
        try {
            // One write: this mod's record and what the other mods gave up or got back.
            await writeManifest(ctx.root, upsert(passed.manifest, record));
        } catch (error) {
            await placement.rollback();
            throw new AppError('IO', 'Could not save the mod list for this game', { cause: error });
        }
    } catch (error) {
        // Back to the manifest as it was: the other mods keep their files, which the rollback put back.
        // The journal stops describing the placement before the old version goes back to the same
        // paths; when that cannot be done everything stays where it is for the next operation to undo.
        if (!version) await settleMoves(ctx);
        else if (await undoJournalledPlacing(ctx)) await restoreStashed(ctx, prepared.original, version);
        throw error;
    }
    // Saved: the install has succeeded, and nothing from here on undoes it. The stash, and a disabled
    // copy of this mod waiting in its park folder, are replaced by this install.
    await finishMoves(ctx, [...(version ? [version.aside] : []), park]);
    for (const rel of spare) {
        const abs = resolveInside(ctx.root, rel);
        await unlinkIfExists(abs).then(() => pruneEmptyDirs(dirname(abs), ctx.root, ctx.protectedDirs)).catch((error: unknown) => ctx.logger.warn(`could not remove ${rel}`, error));
    }
    const notice = progress.notice ?? ((text: string) => progress.log?.(text, 'warn'));
    for (const text of resolved.notices) notice(text);
    return record;
}

/**
 * Installs (or re-installs / replaces) a mod from a staged archive. An existing enabled install
 * with the same key is moved aside first and put back if anything fails. When the mod would replace
 * files the hub manages the user is asked here, while the caller holds the game's lock: a caller
 * that can let go of the lock uses `installOrAsk`.
 */
export async function installStaged(
    ctx: GameContext,
    staged: StagedArchive,
    meta: ModMetadata,
    progress: StepProgress = {},
): Promise<ModRecord> {
    const prepared = await prepareInstall(ctx, staged, meta, progress.signal);
    let overwrite = meta.overwriteManaged === true;
    if (mustAsk(meta, prepared.managed, progress) && progress.ask) overwrite = overwriteChoice(await progress.ask(managedQuestion(meta, prepared.managed)));
    return commitInstall(ctx, staged, meta, prepared, resolveManaged(prepared, meta, overwrite), progress);
}

/** The user's answer to the question `installOrAsk` returned (`signature` as it gave it). */
export interface ManagedAnswer {
    signature: string;
    choice: string;
}

export type InstallOutcome = { record: ModRecord } | { ask: Omit<JobQuestion, 'id'>; signature: string };

/**
 * `installStaged` that never waits for the user: when a question is needed it changes nothing and
 * returns the question, so the caller can let go of the game's lock while the dialog is open and
 * call again with the answer. An answer is used only when it is about the same files; otherwise
 * (something changed meanwhile) the new question is returned.
 */
export async function installOrAsk(ctx: GameContext, staged: StagedArchive, meta: ModMetadata, progress: StepProgress, answer: ManagedAnswer | null): Promise<InstallOutcome> {
    const prepared = await prepareInstall(ctx, staged, meta, progress.signal);
    let overwrite = meta.overwriteManaged === true;
    if (mustAsk(meta, prepared.managed, progress)) {
        const signature = managedSignature(prepared.managed);
        if (answer?.signature !== signature) return { ask: managedQuestion(meta, prepared.managed), signature };
        overwrite = overwriteChoice(answer.choice);
    }
    return { record: await commitInstall(ctx, staged, meta, prepared, resolveManaged(prepared, meta, overwrite), progress) };
}

/**
 * Before a mod is parked: its files that are already in the park folder and no longer in the game (an
 * earlier disable that was cut short) count as parked. Of the rest, only a file the game holds the
 * same bytes of is removed: that one is a spare copy. Anything else may be the only copy of
 * something and stays; when the mod's file in the game is about to be moved to its place, it is
 * renamed out of the way first.
 */
async function reconcilePark(ctx: GameContext, record: ModRecord, park: Aside): Promise<FileRecord[]> {
    const wanted = new Map(record.files.map((f) => [f.path.toLowerCase(), f]));
    const already: FileRecord[] = [];
    let kept = 0;
    for (const item of await walkTree(park.abs, { follow: false, skipErrors: true })) {
        if (item.info.isDirectory()) continue;
        const file = item.info.isFile() ? wanted.get(item.rel.toLowerCase()) : undefined;
        let inGame: string | null = null;
        try {
            const abs = resolveInside(ctx.root, file?.path ?? item.rel);
            if (await lstatOrNull(abs)) inGame = abs;
        } catch {
            // not a path in the game, or one that cannot be looked at: there is nothing to compare with
        }
        if (inGame === null) {
            if (file) already.push(file);
            else kept++;
            continue;
        }
        if (item.info.isFile() && (await sameContent(item.abs, inGame))) {
            const removed = await unlinkIfExists(item.abs).then(() => true, () => false);
            if (!removed) kept++;
            continue;
        }
        if (!file) {
            kept++;
            continue;
        }
        // The game has something else at this path. When the parked copy is the file as it was
        // installed, it is the mod's and the one in the game is not (it stays there, see removeFiles).
        if (file.size !== null && file.sha1 !== null && (await hasSum(item.abs, { size: file.size, sha1: file.sha1 }))) {
            already.push(file);
            continue;
        }
        // Otherwise the file in the game is parked next, at this very path.
        try {
            await moveFile(item.abs, await freeName(`${item.abs}.kept`));
        } catch (error) {
            throw new AppError('IO', `Could not turn "${record.name}" off: a file already waiting in its folder could not be moved out of the way.`, { cause: error });
        }
        ctx.logger.warn(`${record.name}: kept an older parked copy of ${file.path} beside the one being parked`);
        kept++;
    }
    if (already.length === 0 && kept === 0) await park.discard();
    return already;
}

/** `path`, or the first of `path.1`, `path.2`… that nothing has. */
async function freeName(path: string): Promise<string> {
    for (let n = 0; ; n++) {
        const candidate = n === 0 ? path : `${path}.${n}`;
        if (!(await lstatOrNull(candidate))) return candidate;
    }
}

/** `manifest` with `record` in place of the one it has under that key. */
const replaced = (manifest: Manifest, record: ModRecord): Manifest => ({ ...manifest, mods: manifest.mods.map((m) => (m.key === record.key ? record : m)) });

/**
 * Before a mod is uninstalled: other mods that were installed over its files keep those files as
 * backups, to put back when they are removed. This mod will not be there to have them back, so they
 * are dropped now rather than put into the game later as files nobody tracks. Where this mod itself
 * had replaced a file of the game's, that original takes the dropped copy's place, so it is still
 * what comes back. Returns the manifest and the record with that applied; nothing is saved here.
 *
 * Can be run again after an attempt that was not saved (the manifest then still names the copies):
 * a copy only makes way once the original is seen where this mod keeps it. When it is not there, the
 * earlier attempt already moved it into the copy's place, and what is there is left alone.
 */
async function releaseTakenOver(ctx: GameContext, manifest: Manifest, record: ModRecord): Promise<{ manifest: Manifest; record: ModRecord; changed: boolean }> {
    let own = record.backups;
    let changed = false;
    const mods: ModRecord[] = [];
    for (const other of manifest.mods) {
        if (other.key === record.key || !other.backups.some((b) => b.owner?.key === record.key)) {
            mods.push(other);
            continue;
        }
        const backups: BackupRecord[] = [];
        for (const backup of other.backups) {
            if (backup.owner?.key !== record.key) {
                backups.push(backup);
                continue;
            }
            try {
                const held = resolveInside(ctx.root, backup.backupPath);
                const beneath = own.find((b) => b.path.toLowerCase() === backup.path.toLowerCase());
                if (!beneath) {
                    await unlinkIfExists(held);
                } else {
                    const original = resolveInside(ctx.root, beneath.backupPath);
                    if (await isFile(original)) {
                        await unlinkIfExists(held);
                        await moveFile(original, held);
                        await pruneEmptyDirs(dirname(original), ctx.root, ctx.protectedDirs);
                    }
                    // Whose file the original was (this mod had itself been installed over another) goes with it.
                    if (await isFile(held)) backups.push({ path: backup.path, backupPath: backup.backupPath, ...(beneath.owner ? { owner: beneath.owner } : {}) });
                    own = own.filter((b) => b !== beneath);
                }
                await pruneEmptyDirs(dirname(held), ctx.root, ctx.protectedDirs);
                changed = true;
            } catch (error) {
                ctx.logger.warn(`could not drop the copy of ${backup.path} that ${other.name} keeps for ${record.name}`, error);
                backups.push(backup);
            }
        }
        mods.push({ ...other, backups });
    }
    const next = own === record.backups ? record : { ...record, backups: own };
    return { manifest: { ...manifest, mods: mods.map((m) => (m.key === next.key ? next : m)) }, record: next, changed };
}

/**
 * Before an enabled mod's files leave the game: a backup it holds of another mod's file (it was
 * installed over it) must not go back into the game unless that mod is there to have it. When that
 * mod is off, the file joins its other files in its park folder; when it is off with nothing parked,
 * the copy is dropped (turning it on installs its archive again). Where that mod had itself replaced
 * a file of the game's and still keeps the original (see splitCovered), the original takes the
 * copy's place in this mod's backups, so it is what comes back when this mod's file goes. Backups of
 * the game's own files are not touched, and neither is a copy whose mod the manifest does not hold:
 * a mod that is uninstalled takes its copies with it (releaseTakenOver), so that one was lost from a
 * damaged manifest, its other files are still in the game, and the copy goes back among them.
 *
 * Saves the manifest when anything changed, and returns it with the record as it is now. Can be run
 * again after an attempt that was not saved: a file that already reached the park folder is listed,
 * and an original that already took the copy's place is not taken for the copy.
 */
async function settleOwnedBackups(ctx: GameContext, manifest: Manifest, record: ModRecord): Promise<{ manifest: Manifest; record: ModRecord }> {
    const backups: BackupRecord[] = [];
    let next = manifest;
    let changed = false;
    for (const backup of record.backups) {
        const owner = backup.owner ? (next.mods.find((m) => m.key === backup.owner?.key) ?? null) : null;
        if (!backup.owner || !owner || owner.enabled) {
            backups.push(backup);
            continue;
        }
        // The owner's record as this backup leaves it; what was done is kept when a later step fails.
        let mod = owner;
        try {
            const file = backup.owner.file;
            const held = resolveInside(ctx.root, backup.backupPath);
            const beneath = owner.backups.find((b) => b.path.toLowerCase() === backup.path.toLowerCase());
            const original = beneath ? resolveInside(ctx.root, beneath.backupPath) : null;
            const hasOriginal = original !== null && (await isFile(original));
            // The owner's original is not where it keeps it: an earlier attempt moved it here already.
            const heldIsOriginal = beneath !== undefined && !hasOriginal;
            if (owner.parked) {
                const target = join(parkDir(ctx, owner.key), ...file.path.split('/'));
                if (!heldIsOriginal && (await isFile(held))) {
                    if (!(await lstatOrNull(target))) {
                        await mkdir(dirname(target), { recursive: true });
                        await moveFile(held, target);
                    } else if (await sameContent(held, target)) {
                        await unlinkIfExists(held);
                    } else {
                        throw new AppError('FILE_CONFLICT', `A different file is already waiting at ${file.path} in the folder of "${owner.name}"`);
                    }
                }
                const listed = mod.files.some((f) => f.path.toLowerCase() === file.path.toLowerCase());
                if (!listed && (await isFile(target))) mod = { ...mod, files: [...mod.files, file] };
            } else if (!heldIsOriginal) {
                await unlinkIfExists(held);
            }
            if (beneath) {
                if (hasOriginal && original !== null) {
                    await moveFile(original, held);
                    await pruneEmptyDirs(dirname(original), ctx.root, ctx.protectedDirs);
                }
                mod = { ...mod, backups: mod.backups.filter((b) => b !== beneath) };
                if (await isFile(held)) backups.push({ path: backup.path, backupPath: backup.backupPath });
            }
            await pruneEmptyDirs(dirname(held), ctx.root, ctx.protectedDirs);
            changed = true;
        } catch (error) {
            ctx.logger.warn(`could not settle the copy of ${backup.path} that ${record.name} keeps for another mod`, error);
            backups.push(backup);
        }
        if (mod !== owner) {
            next = replaced(next, mod);
            changed = true;
        }
    }
    if (!changed) return { manifest, record };
    const narrowed = { ...record, backups };
    next = replaced(next, narrowed);
    await writeManifest(ctx.root, next);
    return { manifest: next, record: narrowed };
}

/**
 * A mod that is off is uninstalled: originals it still keeps (another mod's file was at their place
 * when it was turned off) go back into the game where their place is free. One whose place is taken
 * stays in the backup folder: it is not this function's to decide whose file is in the way.
 */
async function returnOriginals(ctx: GameContext, record: ModRecord): Promise<void> {
    for (const backup of record.backups) {
        try {
            const abs = resolveInside(ctx.root, backup.path);
            const backupAbs = resolveInside(ctx.root, backup.backupPath);
            if (!(await isFile(backupAbs))) continue;
            if (await lstatOrNull(abs)) {
                ctx.logger.warn(`${record.name}: the original of ${backup.path} stays in ${backup.backupPath}; another file is at its place`);
                continue;
            }
            await mkdirInside(ctx.root, dirname(abs));
            await moveFile(backupAbs, abs);
            await pruneEmptyDirs(dirname(backupAbs), ctx.root, ctx.protectedDirs);
        } catch (error) {
            ctx.logger.warn(`${record.name}: could not put the original of ${backup.path} back; it stays in ${backup.backupPath}`, error);
        }
    }
}

/**
 * Turns an enabled mod off by parking its files in the app's folder in the game (see parkAside), so it
 * can be turned on again without its archive. When files cannot be moved the parked ones are put
 * back, so the mod stays whole and on, and IO is thrown.
 */
async function parkMod(ctx: GameContext, manifest: Manifest, record: ModRecord): Promise<{ kept: KeptFile[] }> {
    const park = parkAside(ctx, record.key);
    // Never emptied first: after a disable that was cut short it holds the only copy of some files.
    const already = await reconcilePark(ctx, record, park);
    const removal = await moveAside(ctx, { op: 'disable', key: record.key, before: record, discard: [] }, record, park, true);
    const parked = [...removal.stashed, ...already];
    for (const file of removal.kept) ctx.logger.warn(`${record.name}: kept ${file.path}. ${file.reason}`);
    const { covered, stuck } = splitCovered(manifest, record.key, removal.remainingBackups);
    if (removal.remainingFiles.length > 0 || stuck.length > 0) {
        // Half parked. If the files cannot go back the journal says where they are, so the next operation moves them first.
        await restoreAside(ctx, 'disable', manifest, { ...record, files: removal.remainingFiles, backups: removal.remainingBackups }, park, parked, record.backups);
        throw new AppError('IO', `Some files of "${record.name}" could not be moved. Close the game and try again.`);
    }
    // Files it had taken over from other mods are back in the game and theirs again.
    const returned = handBack(manifest, removal.restoredBackups);
    // Files left in the game (no longer the mod's) are not part of it any more.
    // An original under another mod's file stays in the record: it comes back when that mod leaves.
    await writeManifest(ctx.root, upsert(returned, { ...record, enabled: false, backups: covered, files: parked, parked: true }));
    await finishMoves(ctx);
    return { kept: removal.kept };
}

/**
 * Removes the mod's files. Uninstalling deletes them, and the record is dropped once they are all
 * gone. Disabling parks them (parkMod). When files cannot be removed, the record is narrowed to what
 * is still in the game and IO is thrown. Both leave files that are no longer the mod's (changed since
 * it installed them) in place and return them in `kept`.
 */
export async function removeMod(ctx: GameContext, key: string, mode: 'uninstall' | 'disable'): Promise<{ kept: KeptFile[] }> {
    await settlePending(ctx);
    let manifest = await loadManifest(ctx);
    let record = manifest.mods.find((m) => m.key === key);
    if (!record) throw new AppError('MOD_NOT_FOUND', 'That mod is not installed');
    if (mode === 'uninstall') {
        // Copies of its files that other mods keep do not come back once it is gone.
        const released = await releaseTakenOver(ctx, manifest, record);
        ({ manifest, record } = released);
        // Saved before any of its own files go, so the records never name a copy that is not there.
        if (released.changed) await writeManifest(ctx.root, manifest);
    }
    if (!record.enabled) {
        if (mode === 'uninstall') {
            await returnOriginals(ctx, record);
            await writeManifest(ctx.root, without(manifest, key));
            await parkAside(ctx, key).discard();
        }
        return { kept: [] };
    }
    ({ manifest, record } = await settleOwnedBackups(ctx, manifest, record));
    if (mode === 'disable') return parkMod(ctx, manifest, record);
    const removal = await removeFiles(ctx, record);
    for (const file of removal.kept) ctx.logger.warn(`${record.name}: kept ${file.path}. ${file.reason}`);
    // Files it had taken over from other mods are back in the game and theirs again.
    const returned = handBack(manifest, removal.restoredBackups);
    if (removal.remainingFiles.length > 0 || removal.remainingBackups.length > 0) {
        await writeManifest(ctx.root, upsert(returned, { ...record, files: removal.remainingFiles, backups: removal.remainingBackups }));
        throw new AppError('IO', `Some files of "${record.name}" could not be removed. Close the game and try again.`);
    }
    await writeManifest(ctx.root, without(returned, key));
    return { kept: removal.kept };
}
