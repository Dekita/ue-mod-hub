/**
 * Install rules: where each file of a mod archive goes inside the game folder.
 * Pure (no fs). A port of the old app's determineInstallPath with its known bugs fixed.
 */
import { relative } from 'node:path';
import type { ArchiveEntry, InstallTarget } from '@shared/types';
import type { GamePaths } from '../core';

export type ResolvedTarget = Exclude<InstallTarget, 'auto'>;

/** Folder of every install target, relative to the game install dir, forward slashes ('' = the install dir). */
export interface InstallLayout {
    /** Unreal project folder name, e.g. "Pal". */
    projectRoot: string;
    dirs: Record<ResolvedTarget, string>;
    /** <project>/Binaries/Win64 (or WinGDK on Xbox). */
    platformBinaries: string;
}

export interface PlannedFile {
    /** Normalised path inside the archive (as listed). */
    archivePath: string;
    /** Destination relative to the game install dir, forward slashes. */
    dest: string;
}

export interface SkippedFile {
    path: string;
    reason: string;
}

export interface InstallPlan {
    target: ResolvedTarget;
    files: PlannedFile[];
    skipped: SkippedFile[];
}

export interface PlanInput {
    entries: readonly ArchiveEntry[];
    layout: InstallLayout;
    target: InstallTarget;
    /** Used to name the folder of a badly packed UE4SS mod (bare Scripts/ at the top). */
    modName: string;
    hints: {
        /** A .pak/.utoc of the archive contains the `ModActor.uasset` marker (Blueprint logic mod). */
        logicModMarker: boolean;
    };
}

const PAK_EXTENSIONS = new Set(['pak', 'ucas', 'utoc', 'sig']);
/** File types the old app accepted anywhere (others only inside a recognised game folder). */
const KNOWN_EXTENSIONS = new Set(['pak', 'ucas', 'utoc', 'sig', 'txt', 'json', 'lua', 'md', 'bk2', 'bmp']);
/** Loose files at the top of an archive that never decide its layout. */
/** Config files some pak mods ship next to the pak and read at runtime. */
const PAK_SIDECAR_EXTENSIONS = new Set(['json', 'ini', 'cfg', 'toml']);
const DOC_EXTENSIONS = new Set(['txt', 'md', 'pdf', 'url', 'html', 'htm', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'nfo', 'rtf']);
const JUNK_NAMES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini']);
/** Folders that mark the top of a UE4SS mod (its own folder goes under Mods/). */
const UE4SS_MOD_MARKERS = new Set(['scripts', 'dlls']);

const toSlash = (p: string): string => p.replace(/\\/g, '/');
const extOf = (p: string): string => {
    const name = p.slice(p.lastIndexOf('/') + 1);
    const dot = name.lastIndexOf('.');
    return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
};
const firstSegment = (p: string): string => p.split('/')[0] ?? '';
const afterFirstSegment = (p: string): string => p.slice(p.indexOf('/') + 1);
const lastSegment = (p: string): string => p.slice(p.lastIndexOf('/') + 1);
const joinRel = (...parts: string[]): string => parts.filter((p) => p !== '').join('/');
const startsWithFolder = (path: string, folder: string): boolean =>
    folder === '' || path.toLowerCase().startsWith(`${folder.toLowerCase()}/`);

/** Builds the layout from a resolved game's absolute paths. */
export function layoutFromPaths(paths: GamePaths, projectRoot: string): InstallLayout {
    const rel = (abs: string): string => toSlash(relative(paths.root, abs));
    const platformBinaries = rel(paths.binaries);
    return {
        projectRoot,
        platformBinaries,
        dirs: {
            gameRoot: '',
            projectRoot: rel(paths.project),
            binaries: platformBinaries.slice(0, platformBinaries.lastIndexOf('/')),
            content: rel(paths.content),
            paks: rel(paths.paks),
            pakMods: rel(paths.pakMods),
            logicMods: rel(paths.logicMods),
            ue4ssMods: rel(paths.ue4ssMods),
            movies: rel(paths.movies),
            splash: rel(paths.splash),
        },
    };
}

interface RootFolder {
    target: ResolvedTarget;
    dir: string;
}

/** Known top-level folder names (case-insensitive) and where their content goes. */
function rootFolder(name: string, layout: InstallLayout): RootFolder | null {
    const key = name.toLowerCase();
    if (key === layout.projectRoot.toLowerCase()) return { target: 'projectRoot', dir: layout.dirs.projectRoot };
    switch (key) {
        case 'binaries':
            return { target: 'binaries', dir: layout.dirs.binaries };
        case 'win64':
        case 'wingdk':
            return { target: 'binaries', dir: layout.platformBinaries };
        case 'content':
            return { target: 'content', dir: layout.dirs.content };
        case 'paks':
            return { target: 'paks', dir: layout.dirs.paks };
        case '~mods':
            return { target: 'pakMods', dir: layout.dirs.pakMods };
        case 'logicmods':
            return { target: 'logicMods', dir: layout.dirs.logicMods };
        case 'mods':
            return { target: 'ue4ssMods', dir: layout.dirs.ue4ssMods };
        case 'movies':
            return { target: 'movies', dir: layout.dirs.movies };
        case 'splash':
            return { target: 'splash', dir: layout.dirs.splash };
        default:
            return null;
    }
}

function isJunk(path: string): boolean {
    return path.split('/').some((s) => s === '__MACOSX') || JUNK_NAMES.has(lastSegment(path).toLowerCase());
}

const isTopLevelDoc = (rel: string): boolean => !rel.includes('/') && DOC_EXTENSIONS.has(extOf(rel));

/** Safe folder name for a UE4SS mod derived from a display name. */
export function folderNameFor(name: string): string {
    const cleaned = name
        .replace(/[^\w .-]+/g, '_')
        .replace(/[. ]+$/, '')
        .trim()
        .slice(0, 64);
    if (cleaned === '' || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(cleaned.split('.')[0] ?? '')) return 'Mod';
    return cleaned;
}

/**
 * Strips single wrapper folders ("MyMod-1.2/…") until the level that holds a known game folder,
 * a UE4SS mod marker, several folders or a real file. Loose docs at the top never block this.
 */
function stripWrappers(paths: readonly string[], layout: InstallLayout): { prefix: string; wrapper: string | null } {
    let prefix = '';
    let wrapper: string | null = null;
    for (;;) {
        const rel = paths.filter((p) => p.startsWith(prefix)).map((p) => p.slice(prefix.length));
        const meaningful = rel.filter((r) => !isTopLevelDoc(r));
        const basis = meaningful.length > 0 ? meaningful : rel;
        if (basis.length === 0 || basis.some((r) => !r.includes('/'))) break;
        const tops = new Set(basis.map(firstSegment));
        if (tops.size !== 1) break;
        const top = [...tops][0] as string;
        if (rootFolder(top, layout) || UE4SS_MOD_MARKERS.has(top.toLowerCase())) break;
        prefix += `${top}/`;
        wrapper = top;
    }
    return { prefix, wrapper };
}

/** Archives are packed for Steam's layout; move Win64 and Win64/Mods content to where this game keeps them. */
function remap(dest: string, layout: InstallLayout): string {
    const rewrites: [string, string][] = [
        [`${layout.dirs.binaries}/Win64`, layout.platformBinaries],
        [`${layout.platformBinaries}/Mods`, layout.dirs.ue4ssMods],
    ];
    let result = dest;
    for (const [from, to] of rewrites) {
        if (from.toLowerCase() === to.toLowerCase()) continue;
        if (startsWithFolder(result, from)) result = joinRel(to, result.slice(from.length + 1));
    }
    return result;
}

function hasUe4ssMarkerAtTop(rels: readonly string[]): boolean {
    return rels.some((r) => r.includes('/') && UE4SS_MOD_MARKERS.has(firstSegment(r).toLowerCase()));
}

interface Candidate {
    archivePath: string;
    rel: string;
    sizeBytes: number;
}

function planExplicit(target: ResolvedTarget, candidates: Candidate[], input: PlanInput, wrapper: string | null): InstallPlan {
    const dir = input.layout.dirs[target];
    const folderName = lastSegment(dir);
    const rels = candidates.map((c) => c.rel);
    const wrapUe4ss = target === 'ue4ssMods' && hasUe4ssMarkerAtTop(rels);
    const modFolder = folderNameFor(wrapper ?? input.modName);
    const files = candidates.map((c) => {
        let rel = c.rel;
        if (wrapUe4ss) rel = joinRel(modFolder, rel);
        else if (folderName !== '' && rel.includes('/') && firstSegment(rel).toLowerCase() === folderName.toLowerCase()) {
            rel = afterFirstSegment(rel);
        }
        return { archivePath: c.archivePath, dest: joinRel(dir, rel) };
    });
    return { target, files, skipped: [] };
}

function planAuto(candidates: Candidate[], input: PlanInput, wrapper: string | null): InstallPlan {
    const { layout } = input;
    const rels = candidates.map((c) => c.rel);
    const hasRootFolder = rels.some((r) => r.includes('/') && rootFolder(firstSegment(r), layout));

    // A UE4SS mod packed without its Mods/ parent: Scripts/ (or dlls/) at the top.
    if (!hasRootFolder && hasUe4ssMarkerAtTop(rels)) {
        const modFolder = folderNameFor(wrapper ?? input.modName);
        const files = candidates.map((c) => ({ archivePath: c.archivePath, dest: joinRel(layout.dirs.ue4ssMods, modFolder, c.rel) }));
        return { target: 'ue4ssMods', files, skipped: [] };
    }

    const files: PlannedFile[] = [];
    const skipped: SkippedFile[] = [];
    const targetCounts = new Map<ResolvedTarget, number>();
    const count = (target: ResolvedTarget): void => {
        targetCounts.set(target, (targetCounts.get(target) ?? 0) + 1);
    };
    const pakTarget: ResolvedTarget = input.hints.logicModMarker ? 'logicMods' : 'pakMods';

    // Folders (inside the archive) that hold a pak: config files beside a pak belong to that mod.
    const dirOf = (rel: string): string => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');
    const pakDirs = new Set(candidates.filter((c) => PAK_EXTENSIONS.has(extOf(c.rel))).map((c) => dirOf(c.rel)));

    for (const c of candidates) {
        const ext = extOf(c.rel);
        const root = c.rel.includes('/') ? rootFolder(firstSegment(c.rel), layout) : null;
        if (root) {
            if (c.sizeBytes === 0 && !KNOWN_EXTENSIONS.has(ext)) {
                skipped.push({ path: c.archivePath, reason: 'Empty file' });
                continue;
            }
            files.push({ archivePath: c.archivePath, dest: remap(joinRel(root.dir, afterFirstSegment(c.rel)), layout) });
            count(root.target);
            continue;
        }
        let target: ResolvedTarget | null = null;
        if (PAK_EXTENSIONS.has(ext)) target = pakTarget;
        else if (ext === 'bk2') target = 'movies';
        else if (ext === 'bmp' && /splash/i.test(lastSegment(c.rel))) target = 'splash';
        else if (PAK_SIDECAR_EXTENSIONS.has(ext) && c.sizeBytes > 0 && pakDirs.has(dirOf(c.rel))) target = pakTarget;
        if (!target) {
            const reason = DOC_EXTENSIONS.has(ext) ? 'Documentation file' : 'Not inside a recognised game folder';
            skipped.push({ path: c.archivePath, reason });
            continue;
        }
        files.push({ archivePath: c.archivePath, dest: joinRel(layout.dirs[target], c.rel) });
        count(target);
    }

    let target: ResolvedTarget = pakTarget;
    let best = 0;
    for (const [candidate, n] of targetCounts) {
        if (n > best) {
            best = n;
            target = candidate;
        }
    }
    return { target, files, skipped };
}

/** Decides where every file of an archive goes. */
export function planInstall(input: PlanInput): InstallPlan {
    const skipped: SkippedFile[] = [];
    const files: ArchiveEntry[] = [];
    for (const entry of input.entries) {
        if (entry.isDirectory) continue;
        if (isJunk(entry.path)) skipped.push({ path: entry.path, reason: 'System file' });
        else files.push(entry);
    }

    const { prefix, wrapper } = stripWrappers(
        files.map((f) => f.path),
        input.layout,
    );
    const candidates: Candidate[] = [];
    for (const file of files) {
        if (!file.path.startsWith(prefix)) {
            skipped.push({ path: file.path, reason: "Outside the mod's folder" });
            continue;
        }
        candidates.push({ archivePath: file.path, rel: file.path.slice(prefix.length), sizeBytes: file.sizeBytes });
    }

    const plan = input.target === 'auto' ? planAuto(candidates, input, wrapper) : planExplicit(input.target, candidates, input, wrapper);

    // Two archive files must never land on the same path (Windows paths are case-insensitive).
    const seen = new Set<string>();
    const unique: PlannedFile[] = [];
    for (const file of plan.files) {
        const key = file.dest.toLowerCase();
        if (seen.has(key)) {
            plan.skipped.push({ path: file.archivePath, reason: 'Another file in the archive has the same destination' });
            continue;
        }
        seen.add(key);
        unique.push(file);
    }
    return { target: plan.target, files: unique, skipped: [...skipped, ...plan.skipped] };
}
