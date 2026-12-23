/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/modloader/drivers.ts
* 
* Holds the loader-specific install, uninstall and status logic, one driver per loader kind.
* 
* The loader-specific parts of install/uninstall/status, one driver per kind. Downloading, staging,
* tracked placement with rollback, the record and the job are shared (install.ts, uninstall.ts).
* 
*/
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { AppError } from '@shared/errors';
import type { ModloaderKind, ModloaderSpec } from '@shared/types';
import type { JobContext, ResolvedGame } from '../core';
import { isFile } from '../base/fs';
import { MANIFEST_FILE } from '../game-files/app-files';
import { buildGamePaths } from '../games/game-paths';
import { updateIni } from './ini';
import type { Placement } from './place';
import { toRelative } from './record';
import { LOADER_LABELS } from './source';

export interface PlaceContext {
    game: ResolvedGame;
    spec: ModloaderSpec;
    job: JobContext;
    placement: Placement;
    /** The extracted release archive. */
    extractDir: string;
    /** Files (relative to the game root) the app's previous install of this loader recorded. */
    previousFiles: ReadonlySet<string>;
    /**
     * Filled by `place`: files of the previous install (relative to the game root) whose content was taken
     * to another place by this install. They are removed with the old version's files even when the
     * player edited them, since the edit lives on in the new place.
     */
    carried?: Set<string>;
    /** Set when placing one of the loader's parts (its id) rather than the loader itself. */
    part?: string;
    /**
     * Filled by `place` for `finish`: the folder the loader now being installed lives in. While both run,
     * the previous version's files are still in the game, so where they are says nothing about the new one.
     */
    loaderDir?: string;
}

export interface LoaderDriver {
    kind: ModloaderKind;
    label: string;
    /** The loader's files are in the game, whoever put them there. */
    detect(game: ResolvedGame): Promise<boolean>;
    /** Paths (relative to the game root, forward slashes) an install, upgrade or uninstall must never remove. */
    isProtected(game: ResolvedGame, rel: string): boolean;
    /** Copies the extracted release into the game through `placement`. */
    place(context: PlaceContext): Promise<void>;
    /** Runs after the files and the spec's patches are placed. */
    finish?(context: PlaceContext): Promise<void>;
    /**
     * What the loader generates itself while the game runs (logs), relative to the game root: an
     * uninstall removes these files, then these folders when nothing else is left in them.
     */
    leftovers?(game: ResolvedGame): { files: string[]; dirs: string[] };
}

const lower = (path: string): string => path.replace(/\\/g, '/').toLowerCase();

// ───────────────────────────── UE4SS ─────────────────────────────

/** The proxy DLL Windows loads into the game, which then loads UE4SS. Other tools ship a proxy of this name too. */
export const UE4SS_PROXY = 'dwmapi.dll';
const UE4SS_CORE = 'UE4SS.dll';
/** The folder UE4SS 3.1 and later keep everything but the proxy in. */
const UE4SS_NESTED = 'ue4ss';

/**
 * UE4SS's own binary present in the binaries folder, whoever put it there: `UE4SS.dll`, beside the
 * game exe or in the `ue4ss` folder of 3.1 and later. Its proxy (`dwmapi.dll`) alone is not UE4SS:
 * other tools load themselves through a proxy of that name. Nor is the `ue4ss` folder alone: after an
 * uninstall it can still hold the player's mods.
 */
export async function hasUe4ssFiles(binaries: string): Promise<boolean> {
    return (await isFile(join(binaries, UE4SS_CORE))) || (await isFile(join(binaries, UE4SS_NESTED, UE4SS_CORE)));
}

/** What UE4SS writes itself when the game runs (never the player's content), relative to the binaries folder. */
const UE4SS_GENERATED_FILES = ['UE4SS.log', 'ue4ss/UE4SS.log'];
/** Folders of the 3.1+ layout that an uninstall leaves behind once they are empty. */
const UE4SS_GENERATED_DIRS = ['ue4ss/Mods', 'ue4ss'];

/** With `stripArchiveRoot`, a single wrapping folder in the archive is skipped. */
async function contentRoot(extractDir: string, strip: boolean, job: JobContext): Promise<string> {
    if (!strip) return extractDir;
    const entries = await readdir(extractDir, { withFileTypes: true });
    const only = entries.length === 1 ? entries[0] : undefined;
    if (only?.isDirectory()) return join(extractDir, only.name);
    job.log('Archive has no single root folder to strip; installing it as is', 'warn');
    return extractDir;
}

/**
 * The player's own UE4SS files, relative to the binaries folder (lower case): its settings and the list
 * of mods that are switched on, in the flat layout and in the `ue4ss` folder of 3.1 and later.
 */
const UE4SS_USER_FILES: ReadonlySet<string> = new Set(
    ['ue4ss-settings.ini', 'mods/mods.txt', 'mods/mods.json'].flatMap((file) => [file, `ue4ss/${file}`]),
);

/** The UE4SS files a player edits, relative to the folder UE4SS lives in. */
const UE4SS_CARRIED_FILES = ['UE4SS-settings.ini', 'Mods/mods.txt', 'Mods/mods.json'];

/**
 * Which layout the app's previous install used, from the files it recorded (lower case, relative to
 * the game root): 'ue4ss' when UE4SS.dll is in that folder, '' when it is beside the exe, null when
 * neither was recorded (no previous install by the app).
 */
function installedLayout(game: ResolvedGame, previous: ReadonlySet<string>): string | null {
    const binaries = lower(toRelative(game.paths.root, game.paths.binaries));
    if (previous.has(`${binaries}/${UE4SS_NESTED}/${lower(UE4SS_CORE)}`)) return UE4SS_NESTED;
    if (previous.has(`${binaries}/${lower(UE4SS_CORE)}`)) return '';
    return null;
}

/**
 * The mods the app installed, from its mods record: each one's name and the files it owns in the game
 * (lower case, relative to the game root; for a mod that is switched off, where they go back to).
 * They are the mods service's to move: its record names each file's place.
 */
async function recordedMods(root: string): Promise<{ name: string; files: string[] }[]> {
    const mods: { name: string; files: string[] }[] = [];
    try {
        const json = JSON.parse((await readFile(join(root, MANIFEST_FILE), 'utf8')).replace(/^﻿/, '')) as { mods?: unknown };
        for (const mod of Array.isArray(json.mods) ? json.mods : []) {
            const { name, key, files } = (mod ?? {}) as { name?: unknown; key?: unknown; files?: unknown };
            const paths = (Array.isArray(files) ? files : []).map((file) => (file as { path?: unknown } | null)?.path).filter((path): path is string => typeof path === 'string');
            mods.push({ name: typeof name === 'string' && name ? name : String(key), files: paths.map(lower) });
        }
    } catch {
        // no record (or an unreadable one): nothing is known to be a mod's
    }
    return mods;
}

/** Every file under `dir` (links and anything unreadable skipped), relative to it. */
async function* looseFiles(dir: string, rel = ''): AsyncGenerator<string> {
    let entries;
    try {
        entries = await readdir(dir, { withFileTypes: true });
    } catch {
        return;
    }
    for (const entry of entries) {
        const childRel = rel ? `${rel}/${entry.name}` : entry.name;
        if (entry.isDirectory()) yield* looseFiles(join(dir, entry.name), childRel);
        else if (entry.isFile()) yield childRel;
    }
}

/**
 * An update that changes the folder layout (`from` and `to`: '' for beside the exe, 'ue4ss' for that
 * folder). What the player made is taken to where the new UE4SS reads it, through `placement`, so a
 * failed install puts all of it back:
 *  - their settings and mod list replace the release's copies, and the old ones are removed with the
 *    old version's files (also when they were edited: they now live in the new place);
 *  - mods they put in the old Mods folder by hand are moved to the new one. They stay theirs: not
 *    recorded, so uninstalling UE4SS leaves them;
 *  - mods the app installed are not moved here: their files and its mods record go together, so the
 *    mods service moves them once this install is done (mods/relocate.ts). They are named in a notice.
 */
async function carryAcrossLayouts(
    { game, job, placement, previous, carried }: Pick<PlaceContext, 'game' | 'job' | 'placement' | 'carried'> & { previous: ReadonlySet<string> },
    from: string,
    to: string,
): Promise<void> {
    const root = game.paths.root;
    const oldRoot = join(game.paths.binaries, from);
    const newRoot = join(game.paths.binaries, to);
    const userFiles = new Set(UE4SS_CARRIED_FILES.map(lower));
    const taken: string[] = [];
    const left: string[] = [];
    for (const file of UE4SS_CARRIED_FILES) {
        const source = join(oldRoot, ...file.split('/'));
        if (!(await isFile(source))) continue;
        const dest = join(newRoot, ...file.split('/'));
        // A file there that this install did not place is the player's own, already where the new version
        // reads it (they moved to this layout by hand, and the app's record is older): it is the newer
        // one, and is never replaced by the old. Only the release's own copy, placed just now, is.
        if ((await isFile(dest)) && !placement.files.has(toRelative(root, dest))) {
            left.push(file);
            continue;
        }
        await placement.placeFile(source, dest);
        carried?.add(toRelative(root, source));
        taken.push(file);
    }
    if (taken.length > 0) job.log(`Moved your ${taken.join(', ')} to ${toRelative(root, newRoot)}, where this version of UE4SS reads them`);
    if (left.length > 0) job.log(`Kept the ${left.join(', ')} already in ${toRelative(root, newRoot)}; the older one in ${toRelative(root, oldRoot) || '.'} was not copied over it`);

    const oldMods = join(oldRoot, 'Mods');
    const oldModsKey = `${lower(toRelative(root, oldMods))}/`;
    const mods = await recordedMods(root);
    const owned = new Set(mods.flatMap((mod) => mod.files));
    // Switched-off mods count too: their record names the old folder as where they go when switched on.
    const appMods = mods.filter((mod) => mod.files.some((file) => file.startsWith(oldModsKey))).map((mod) => mod.name);
    let moved = 0;
    let inTheWay = 0;
    for await (const rel of looseFiles(oldMods)) {
        job.throwIfCancelled();
        const source = join(oldMods, ...rel.split('/'));
        const key = lower(toRelative(root, source));
        // The old version's own files go with it, and the mod list was dealt with above.
        if (previous.has(key) || userFiles.has(`mods/${lower(rel)}`)) continue;
        if (owned.has(key)) continue;
        if (await placement.moveFile(source, join(newRoot, 'Mods', ...rel.split('/')))) moved++;
        else inTheWay++;
    }
    if (moved > 0) job.log(`Moved ${moved} file(s) of your own mods from ${toRelative(root, oldMods)} to ${toRelative(root, join(newRoot, 'Mods'))}`);
    if (inTheWay > 0) job.log(`${inTheWay} file(s) in ${toRelative(root, oldMods)} were left there: the new version has files of the same name`, 'warn');
    if (appMods.length > 0) {
        job.notice(
            `This version of UE4SS loads mods from ${toRelative(root, join(newRoot, 'Mods'))}. These mods were installed into ${toRelative(root, oldMods)} and are moved there once the update is done: ${appMods.sort().join(', ')}.`,
        );
    }
}

export const ue4ssDriver: LoaderDriver = {
    kind: 'ue4ss',
    label: LOADER_LABELS.ue4ss,
    detect: (game) => hasUe4ssFiles(game.paths.binaries),
    isProtected: () => false,
    leftovers: (game) => {
        const rel = (path: string): string => toRelative(game.paths.root, join(game.paths.binaries, ...path.split('/')));
        return { files: UE4SS_GENERATED_FILES.map(rel), dirs: UE4SS_GENERATED_DIRS.map(rel) };
    },

    /**
     * The player's settings and mod list that are already there are kept, over a previous install by the
     * app (a reinstall or an update) and over a UE4SS they installed by hand alike; the release's copies
     * are only placed where there is none yet. (With no UE4SS in the game, a settings file found there is
     * a leftover, and the release's own replaces it.)
     * When the new release uses the other folder layout (everything beside the exe, or in `ue4ss`), they
     * are carried over to where the new UE4SS reads them, and so are the player's own mods.
     * A `dwmapi.dll` that is there without UE4SS is another tool's: it is saved, and put back on uninstall.
     */
    async place(context) {
        const { game, spec, job, placement, extractDir, previousFiles, carried } = context;
        const binaries = game.paths.binaries;
        const content = await contentRoot(extractDir, spec.stripArchiveRoot ?? false, job);
        const previous = new Set([...previousFiles].map(lower));
        const proxyPath = join(binaries, UE4SS_PROXY);
        // Looked at before anything is copied: a UE4SS that is there already, whoever installed it.
        const present = await hasUe4ssFiles(binaries);
        const foreignProxy = !previous.has(lower(toRelative(game.paths.root, proxyPath))) && !present && (await isFile(proxyPath));
        // Over a UE4SS the app installed or one the player installed by hand, the settings and mod list are
        // theirs. With no UE4SS there, a settings file is a leftover and the release's own is placed.
        const replacing = previousFiles.size > 0 || present;
        const kept: string[] = [];
        const keep = async (dest: string): Promise<boolean> => {
            if (!replacing || !UE4SS_USER_FILES.has(lower(toRelative(binaries, dest))) || !(await isFile(dest))) return false;
            kept.push(toRelative(binaries, dest));
            return true;
        };
        const from = installedLayout(game, previous);
        const to = (await isFile(join(content, UE4SS_NESTED, UE4SS_CORE))) ? UE4SS_NESTED : (await isFile(join(content, UE4SS_CORE))) ? '' : null;
        if (to !== null) context.loaderDir = join(binaries, to);
        await placement.placeTree(content, binaries, job.signal, undefined, keep, (dest) => foreignProxy && lower(dest) === lower(proxyPath));
        job.log(`Copied ${placement.files.size} file(s) into ${binaries}`);
        if (foreignProxy) job.log(`Another tool's ${UE4SS_PROXY} was replaced; it is restored if you uninstall UE4SS`, 'warn');
        if (kept.length > 0) job.log(`Kept your ${kept.join(', ')} (settings and the mod list are never replaced)`);
        if (from !== null && to !== null && from !== to) await carryAcrossLayouts({ game, job, placement, previous, carried }, from, to);
    },

    /**
     * UE4SS-settings.ini overrides from the config, written to the ini of the layout this install placed
     * (the ini is in binaries/ue4ss in newer builds): an update to the other layout still has the old
     * version's files in the game at this point. Written through the placement, so the player's own ini
     * (kept by `place`) is put back as it was when the install fails or is cancelled after this.
     */
    async finish({ game, spec, job, placement, loaderDir }) {
        const entries = Object.entries(spec.settings);
        if (entries.length === 0) return;
        const folder = loaderDir ?? (await buildGamePaths(game.paths.root, game.platform, game.target)).ue4ssRoot;
        const iniPath = join(folder, 'UE4SS-settings.ini');
        let text: string;
        try {
            text = await readFile(iniPath, 'utf8');
        } catch {
            job.log('UE4SS-settings.ini not found; default settings were not applied', 'warn');
            return;
        }
        await placement.writeText(iniPath, updateIni(text, spec.settings));
        for (const [key, value] of entries) job.log(`Set ${key} = ${String(value)}`);
    },
};

// ───────────────────────────── DNA:UE ─────────────────────────────

/** DNA's core: `<project>/DNA/DNA.dll`. */
export const DNA_CORE = 'DNA.dll';
/** The loader DNA puts beside the game exe. */
export const DNA_LOADER = 'version.dll';
/** Everything the player or a game run makes. Never shipped, never removed. */
const DNA_SAVED = 'saved';
const MAX_SEARCH_DEPTH = 3;

async function childDirs(dir: string): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    try {
        for (const entry of await readdir(dir, { withFileTypes: true })) {
            if (entry.isDirectory() && entry.name !== '__MACOSX') map.set(entry.name.toLowerCase(), entry.name);
        }
    } catch {
        // unreadable: no children
    }
    return map;
}

/**
 * The `<Project>` tree inside an extracted DNA release (`SB/{Binaries,DNA,Content}` beside a README.txt):
 * a folder named like the game's project root that holds `DNA`, else a folder that directly holds both
 * `Binaries` and `DNA`. With `dnaOnly` (a part, e.g. a per-game profile), also the first folder that
 * holds `DNA`. Searched breadth-first, a few levels deep. Null when the archive has none of these.
 */
export async function findDnaTree(extractDir: string, projectRoot: string, dnaOnly = false): Promise<string | null> {
    const levels: string[][] = [[extractDir]];
    for (let depth = 0; depth <= MAX_SEARCH_DEPTH; depth++) {
        const next: string[] = [];
        for (const dir of levels[depth] ?? []) {
            const children = await childDirs(dir);
            const named = children.get(projectRoot.toLowerCase());
            if (named && (await childDirs(join(dir, named))).has('dna')) return join(dir, named);
            next.push(...[...children.values()].map((name) => join(dir, name)));
        }
        levels.push(next);
    }
    for (const level of levels) {
        for (const dir of level) {
            const children = await childDirs(dir);
            if (children.has('binaries') && children.has('dna')) return dir;
        }
    }
    if (dnaOnly) {
        for (const level of levels) {
            for (const dir of level) if ((await childDirs(dir)).has('dna')) return dir;
        }
    }
    return null;
}

async function* walkFiles(dir: string, rel = ''): AsyncGenerator<{ abs: string; rel: string }> {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
        const abs = join(dir, entry.name);
        const childRel = rel ? `${rel}/${entry.name}` : entry.name;
        if (entry.isSymbolicLink()) throw new AppError('ARCHIVE_UNSAFE', `Links are not allowed: ${childRel}`);
        if (entry.isDirectory()) yield* walkFiles(abs, childRel);
        else if (entry.isFile()) yield { abs, rel: childRel };
    }
}

export const dnaDriver: LoaderDriver = {
    kind: 'dna',
    label: LOADER_LABELS.dna,
    detect: (game) => isFile(join(game.paths.dnaRoot, DNA_CORE)),

    isProtected(game, rel) {
        const saved = `${lower(toRelative(game.paths.root, game.paths.dnaRoot))}/${DNA_SAVED}`;
        const key = lower(rel);
        return key === saved || key.startsWith(`${saved}/`);
    },

    async place({ game, job, placement, extractDir, previousFiles, part }) {
        // A part (e.g. a per-game profile) may hold only a DNA folder, without the loader's version.dll.
        const tree = await findDnaTree(extractDir, game.target.projectRoot, part !== undefined);
        if (!tree) {
            throw new AppError(
                'ARCHIVE_INVALID',
                part
                    ? `This archive does not look like a DNA:UE download: it has no DNA folder.`
                    : `This archive does not look like a DNA:UE release: it has no ${game.target.projectRoot}\\DNA folder.`,
            );
        }
        const loaderPath = join(game.paths.binaries, DNA_LOADER);
        const loaderRel = toRelative(game.paths.root, loaderPath);
        // A version.dll that neither this app nor an existing DNA install put there belongs to another tool.
        const foreignLoader =
            !previousFiles.has(loaderRel) && !(await isFile(join(game.paths.dnaRoot, DNA_CORE))) && (await isFile(loaderPath));
        let skippedSaved = 0;
        let placedLoader = false;
        for await (const file of walkFiles(tree)) {
            job.throwIfCancelled();
            const key = file.rel.toLowerCase();
            if (key === `dna/${DNA_SAVED}` || key.startsWith(`dna/${DNA_SAVED}/`)) {
                skippedSaved++;
                continue;
            }
            // Releases are packed for Steam's Win64 folder; the game's binaries folder may differ (WinGDK).
            const dest = key.startsWith('binaries/win64/') ? join(game.paths.binaries, ...file.rel.split('/').slice(2)) : join(game.paths.project, ...file.rel.split('/'));
            const isLoader = lower(dest) === lower(loaderPath);
            await placement.placeFile(file.abs, dest, { keepOriginal: isLoader && foreignLoader });
            if (isLoader) placedLoader = true;
        }
        if (!placedLoader && part === undefined) job.log(`The release has no Binaries\\Win64\\${DNA_LOADER}; DNA will not load without it`, 'warn');
        if (skippedSaved > 0) job.log(`Skipped ${skippedSaved} file(s) under DNA\\Saved (your settings are never replaced)`);
        if (foreignLoader && placedLoader) job.log("Another tool's version.dll was replaced; it is restored if you uninstall DNA", 'warn');
        job.log(`Copied ${placement.files.size} file(s) into ${game.paths.project}`);
    },
};

export const LOADER_DRIVERS: Record<ModloaderKind, LoaderDriver> = { ue4ss: ue4ssDriver, dna: dnaDriver };
