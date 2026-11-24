/**
 * The loader-specific parts of install/uninstall/status, one driver per kind. Downloading, staging,
 * tracked placement with rollback, the record and the job are shared (install.ts, uninstall.ts).
 */
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AppError } from '@shared/errors';
import type { ModloaderKind, ModloaderSpec } from '@shared/types';
import type { JobContext, ResolvedGame } from '../core';
import { buildGamePaths, isDirectory, isFile } from '../games/validate';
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
}

const lower = (path: string): string => path.replace(/\\/g, '/').toLowerCase();

// ───────────────────────────── UE4SS ─────────────────────────────

/** UE4SS files present in the binaries folder, whoever put them there. */
export async function hasUe4ssFiles(binaries: string): Promise<boolean> {
    return (await isFile(join(binaries, 'dwmapi.dll'))) || (await isDirectory(join(binaries, 'ue4ss'))) || (await isFile(join(binaries, 'UE4SS.dll')));
}

/** With `stripArchiveRoot`, a single wrapping folder in the archive is skipped. */
async function contentRoot(extractDir: string, strip: boolean, job: JobContext): Promise<string> {
    if (!strip) return extractDir;
    const entries = await readdir(extractDir, { withFileTypes: true });
    const only = entries.length === 1 ? entries[0] : undefined;
    if (only?.isDirectory()) return join(extractDir, only.name);
    job.log('Archive has no single root folder to strip; installing it as is', 'warn');
    return extractDir;
}

export const ue4ssDriver: LoaderDriver = {
    kind: 'ue4ss',
    label: LOADER_LABELS.ue4ss,
    detect: (game) => hasUe4ssFiles(game.paths.binaries),
    isProtected: () => false,

    async place({ game, spec, job, placement, extractDir }) {
        await placement.placeTree(await contentRoot(extractDir, spec.stripArchiveRoot ?? false, job), game.paths.binaries, job.signal);
        job.log(`Copied ${placement.files.size} file(s) into ${game.paths.binaries}`);
    },

    /** UE4SS-settings.ini overrides from the config (the ini moved to binaries/ue4ss in newer builds). */
    async finish({ game, spec, job }) {
        const entries = Object.entries(spec.settings);
        if (entries.length === 0) return;
        const paths = await buildGamePaths(game.paths.root, game.platform, game.target);
        const iniPath = join(paths.ue4ssRoot, 'UE4SS-settings.ini');
        let text: string;
        try {
            text = await readFile(iniPath, 'utf8');
        } catch {
            job.log('UE4SS-settings.ini not found; default settings were not applied', 'warn');
            return;
        }
        await writeFile(iniPath, updateIni(text, spec.settings), 'utf8');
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
 * `Binaries` and `DNA`. Searched breadth-first, a few levels deep. Null when the archive has neither.
 */
export async function findDnaTree(extractDir: string, projectRoot: string): Promise<string | null> {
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

    async place({ game, job, placement, extractDir, previousFiles }) {
        const tree = await findDnaTree(extractDir, game.target.projectRoot);
        if (!tree) {
            throw new AppError('ARCHIVE_INVALID', `This archive does not look like a DNA:UE release: it has no ${game.target.projectRoot}\\DNA folder.`);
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
        if (!placedLoader) job.log(`The release has no Binaries\\Win64\\${DNA_LOADER}; DNA will not load without it`, 'warn');
        if (skippedSaved > 0) job.log(`Skipped ${skippedSaved} file(s) under DNA\\Saved (your settings are never replaced)`);
        if (foreignLoader && placedLoader) job.log("Another tool's version.dll was replaced; it is restored if you uninstall DNA", 'warn');
        job.log(`Copied ${placement.files.size} file(s) into ${game.paths.project}`);
    },
};

export const LOADER_DRIVERS: Record<ModloaderKind, LoaderDriver> = { ue4ss: ue4ssDriver, dna: dnaDriver };
