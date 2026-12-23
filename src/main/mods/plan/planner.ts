/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/plan/planner.ts
* 
* Plans where each file of a mod archive is installed inside the game folder, without touching the
* file system.
* 
* Install rules: where each file of a mod archive goes inside the game folder. Pure (no fs).
* 
* The per-file decisions (junk, known folders, loose files by type) come from data: the built-in
* Unreal profile (ue-profile.ts) merged with the game's own rules (rule-engine.ts). What looks at
* the archive as a whole stays here as code: wrapper folders, UE4SS and DNA:UE mod folders, the
* platform remap, the majority target and the safety checks at the end.
* 
*/
import type { ArchiveEntry, InstallTarget } from '@shared/types';
import { fileRuleMatches, matchesGlob } from './rule-engine';
import type { ArchiveFacts, InstallRules, ResolvedTarget, UnitRule } from './rule-engine';
import { UE_PROFILE } from './ue-profile';
import type { InstallLayout } from './layout';
import { dirOf, joinRel } from '@shared/rel-path';
import { isAppOwnedPath } from '../../game-files/app-files';
import { extOf, isWindowsReservedName } from '../../base/file-names';

export type { ResolvedTarget } from './rule-engine';

export interface PlannedFile {
    /** Normalised path inside the archive (as listed). */
    archivePath: string;
    /** Destination relative to the game install dir, forward slashes. */
    dest: string;
    /** Target folder the file lands in. */
    target: ResolvedTarget;
    /** Id of the rule that placed it, e.g. "builtin:pak", "root:content" or "game:palschema". */
    rule: string;
}

export interface SkippedFile {
    path: string;
    reason: string;
}

export interface InstallPlan {
    target: ResolvedTarget;
    files: PlannedFile[];
    skipped: SkippedFile[];
    /** Loader kinds ("ue4ss", "dna") and framework ids the placed files need, in first-seen order. */
    needs: string[];
}

export interface PlanInput {
    entries: readonly ArchiveEntry[];
    layout: InstallLayout;
    target: InstallTarget;
    /** Used to name the folder of a badly packed UE4SS mod (bare Scripts/ at the top). */
    modName: string;
    /** Facts code worked out from the archive's files (facts.ts). */
    hints: ArchiveFacts;
    /** The built-in profile merged with the game's rules. Default: the built-in profile. */
    rules?: InstallRules;
}

/** Folders that mark the top of a UE4SS mod (its own folder goes under Mods/). */
const UE4SS_MOD_MARKERS = new Set(['scripts', 'dlls']);
/**
 * Files that mark a DNA:UE mod folder (DNA's Docs/ModConfig.md, "The manifest"): the same manifest is
 * used by plugins (DNA\Mods\<Mod>) and DataPatcher patch mods (DNA\Patches\<Mod>); plugin.json is the old name.
 */
const DNA_MANIFESTS = new Set(['manifest.json', 'manifest.jsonc', 'plugin.json', 'plugin.jsonc']);
/** Files that make a DNA folder a plugin (code or content) rather than a JSON-only patch mod. */
const DNA_PLUGIN_EXTENSIONS = new Set(['dll', 'pak', 'utoc', 'ucas']);
/** Patch files of a DataPatcher patch mod. */
const DNA_PATCH_EXTENSIONS = new Set(['json', 'jsonc']);

const firstSegment = (p: string): string => p.split('/')[0] ?? '';
const afterFirstSegment = (p: string): string => p.slice(p.indexOf('/') + 1);
const lastSegment = (p: string): string => p.slice(p.lastIndexOf('/') + 1);
const startsWithFolder = (path: string, folder: string): boolean =>
    folder === '' || path.toLowerCase().startsWith(`${folder.toLowerCase()}/`);

const dnaRule = (target: 'dnaMods' | 'dnaPatches'): string => (target === 'dnaMods' ? 'builtin:dna-mod' : 'builtin:dna-patch');

/** One plan in the making: the layout, the merged rules and the facts. */
interface Planner {
    input: PlanInput;
    layout: InstallLayout;
    rules: InstallRules;
}

interface RootFolder {
    target: ResolvedTarget;
    dir: string;
    rule: string;
}

/** Known top-level folder names (case-insensitive) and where their content goes. */
function rootFolder(name: string, p: Planner): RootFolder | null {
    const { layout } = p;
    const key = name.toLowerCase();
    if (key === layout.projectRoot.toLowerCase()) return { target: 'projectRoot', dir: layout.dirs.projectRoot, rule: 'root:project' };
    const to = Object.hasOwn(p.rules.roots, key) ? p.rules.roots[key] : undefined;
    const rule = `root:${key}`;
    if (!to) return null;
    if (to === 'platformBinaries') return { target: 'binaries', dir: layout.platformBinaries, rule };
    if (to === 'dnaRoot') return { target: 'projectRoot', dir: layout.dnaRoot, rule };
    return { target: to, dir: layout.dirs[to], rule };
}

function isJunk(path: string, rules: InstallRules): boolean {
    if (path.split('/').some((s) => rules.junkFolders.includes(s))) return true;
    if (rules.junkNames.includes(lastSegment(path).toLowerCase())) return true;
    return rules.junkGlobs.some((glob) => matchesGlob(glob, path));
}

const isTopLevelDoc = (rel: string, rules: InstallRules): boolean => !rel.includes('/') && rules.docExtensions.has(extOf(rel));

/** Safe folder name for a UE4SS mod derived from a display name. */
export function folderNameFor(name: string): string {
    const cleaned = name
        .replace(/[^\w .-]+/g, '_')
        .replace(/[. ]+$/, '')
        .trim()
        .slice(0, 64);
    if (cleaned === '' || isWindowsReservedName(cleaned)) return 'Mod';
    return cleaned;
}

/**
 * Strips single wrapper folders ("MyMod-1.2/…") until the level that holds a known game folder,
 * a UE4SS mod marker, several folders or a real file. Loose docs at the top never block this.
 */
function stripWrappers(paths: readonly string[], p: Planner): { prefix: string; wrapper: string | null } {
    let prefix = '';
    let wrapper: string | null = null;
    for (;;) {
        const rel = paths.filter((path) => path.startsWith(prefix)).map((path) => path.slice(prefix.length));
        const meaningful = rel.filter((r) => !isTopLevelDoc(r, p.rules));
        const basis = meaningful.length > 0 ? meaningful : rel;
        if (basis.length === 0 || basis.some((r) => !r.includes('/'))) break;
        const tops = new Set(basis.map(firstSegment));
        if (tops.size !== 1) break;
        const top = [...tops][0] as string;
        if (rootFolder(top, p) || UE4SS_MOD_MARKERS.has(top.toLowerCase()) || isUnitMarkerFolder(top, p.rules)) break;
        prefix += `${top}/`;
        wrapper = top;
    }
    return { prefix, wrapper };
}

/** A folder name a unit rule uses as its marker (its parent is the mod, so it is never a wrapper). */
function isUnitMarkerFolder(name: string, rules: InstallRules): boolean {
    const key = name.toLowerCase();
    return rules.units.some((rule) => rule.markerFolder?.some((m) => m.toLowerCase() === key));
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

/**
 * The deepest target folder holding `dest`, or null when none does (the game root holds every
 * path, so it only wins when nothing deeper does). Used for files placed through a parent folder
 * such as the project folder, whose own target says little about where they land.
 */
function targetOfDest(dest: string, layout: InstallLayout): ResolvedTarget | null {
    let best: ResolvedTarget | null = null;
    let depth = -1;
    for (const [target, dir] of Object.entries(layout.dirs) as [ResolvedTarget, string][]) {
        if (dir === '' || !startsWithFolder(dest, dir)) continue;
        if (dir.length > depth) {
            best = target;
            depth = dir.length;
        }
    }
    return best;
}

const isDnaManifest = (rel: string): boolean => !rel.includes('/') && DNA_MANIFESTS.has(rel.toLowerCase());

/**
 * Where a DNA mod folder goes, from its files (relative to the folder): a DLL or pak makes it a plugin
 * (dnaMods); only .json/.jsonc files (plus docs and pictures) make it a DataPatcher patch mod (dnaPatches).
 */
function dnaFolderTarget(rels: readonly string[], rules: InstallRules): 'dnaMods' | 'dnaPatches' {
    if (rels.some((r) => DNA_PLUGIN_EXTENSIONS.has(extOf(r)))) return 'dnaMods';
    const meaningful = rels.filter((r) => !rules.docExtensions.has(extOf(r)));
    return meaningful.length > 0 && meaningful.every((r) => DNA_PATCH_EXTENSIONS.has(extOf(r))) ? 'dnaPatches' : 'dnaMods';
}

/** A DNA mod folder: has a manifest at its top and nothing that marks a UE4SS mod. */
function isDnaModFolder(rels: readonly string[]): boolean {
    return rels.some(isDnaManifest) && !hasUe4ssMarkerAtTop(rels) && !rels.some((r) => !r.includes('/') && r.toLowerCase() === 'enabled.txt');
}

/** Groups paths by their first folder: folder → paths inside it. Null when a (non-doc) file sits at the top. */
function byTopFolder(rels: readonly string[], rules: InstallRules): Map<string, string[]> | null {
    const groups = new Map<string, string[]>();
    for (const rel of rels) {
        if (!rel.includes('/')) {
            if (isTopLevelDoc(rel, rules)) continue;
            return null;
        }
        const top = firstSegment(rel);
        groups.set(top, [...(groups.get(top) ?? []), afterFirstSegment(rel)]);
    }
    return groups;
}

interface Candidate {
    archivePath: string;
    rel: string;
    sizeBytes: number;
}

type PartialPlan = Omit<InstallPlan, 'needs'>;

/**
 * DNA layouts that need the manifest to be recognised (only for games that support DNA):
 *  - the mod folder itself at the top (`manifest.json`, `MyMod.dll` …) → dnaX/<wrapper or mod name>/
 *  - several mod folders at the top, each with a manifest → dnaX/<folder>/
 *  - `Mods/<Mod>/manifest.json` (packed like DNA's own folder) → dnaMods instead of UE4SS's Mods
 * Null when the archive is not one of these, so the generic rules apply.
 */
function planDna(candidates: Candidate[], p: Planner, wrapper: string | null): PartialPlan | null {
    const { layout, rules } = p;
    if (!layout.dnaSupported) return null;
    const rels = candidates.map((c) => c.rel);

    // The manifest at the top wins: inside a DNA mod folder, paks may sit in any sub-folder (even "Paks/").
    if (isDnaModFolder(rels)) {
        const target = dnaFolderTarget(rels, rules);
        const folder = folderNameFor(wrapper ?? p.input.modName);
        const files = candidates.map((c) => ({ archivePath: c.archivePath, dest: joinRel(layout.dirs[target], folder, c.rel), target, rule: dnaRule(target) }));
        return { target, files, skipped: [] };
    }
    if (rels.some((r) => r.includes('/') && rootFolder(firstSegment(r), p) && firstSegment(r).toLowerCase() !== 'mods')) return null;

    const groups = byTopFolder(rels, rules);
    if (!groups || groups.size === 0) return null;
    const topKeys = [...groups.keys()];
    const isModsFolder = topKeys.length === 1 && topKeys[0]!.toLowerCase() === 'mods';
    const folders = isModsFolder ? byTopFolder(groups.get(topKeys[0]!)!, rules) : groups;
    if (!folders || folders.size === 0 || ![...folders.values()].every(isDnaModFolder)) return null;
    if (!isModsFolder && topKeys.some((top) => rootFolder(top, p))) return null;

    const targets = new Map(
        [...folders].map(([folder, inner]) => [folder, isModsFolder ? ('dnaMods' as const) : dnaFolderTarget(inner, rules)] as const),
    );
    const files: PlannedFile[] = [];
    const skipped: SkippedFile[] = [];
    for (const c of candidates) {
        const rel = isModsFolder ? afterFirstSegment(c.rel) : c.rel;
        const target = rel.includes('/') && c.rel.includes('/') ? targets.get(firstSegment(rel)) : undefined;
        if (!target) {
            skipped.push({ path: c.archivePath, reason: 'Documentation file' });
            continue;
        }
        files.push({ archivePath: c.archivePath, dest: joinRel(layout.dirs[target], rel), target, rule: dnaRule(target) });
    }
    const counts = [...targets.values()];
    const target = counts.filter((t) => t === 'dnaPatches').length > counts.length / 2 ? 'dnaPatches' : 'dnaMods';
    return { target, files, skipped };
}

function planExplicit(target: ResolvedTarget, candidates: Candidate[], p: Planner, wrapper: string | null): PartialPlan {
    const dir = p.layout.dirs[target];
    const folderName = lastSegment(dir);
    const rels = candidates.map((c) => c.rel);
    const wrapUe4ss = target === 'ue4ssMods' && hasUe4ssMarkerAtTop(rels);
    const modFolder = folderNameFor(wrapper ?? p.input.modName);
    // A DNA mod is a folder: files at the top of the archive get one (named after the wrapper or the mod).
    const wrapDna = (target === 'dnaMods' || target === 'dnaPatches') && rels.some((r) => !r.includes('/') && !isTopLevelDoc(r, p.rules));
    const rule = `explicit:${target}`;
    const files = candidates.map((c) => {
        let rel = c.rel;
        if (wrapUe4ss || wrapDna) rel = joinRel(modFolder, rel);
        else if (folderName !== '' && rel.includes('/') && firstSegment(rel).toLowerCase() === folderName.toLowerCase()) {
            rel = afterFirstSegment(rel);
        }
        return { archivePath: c.archivePath, dest: joinRel(dir, rel), target, rule };
    });
    return { target, files, skipped: [] };
}

/** The folder (inside the archive) a unit rule's marker makes into one mod, or null. */
function unitFolderOf(rule: UnitRule, rel: string): string | null {
    const segments = rel.split('/');
    const name = (segments.at(-1) ?? '').toLowerCase();
    if (rule.marker?.some((m) => m.toLowerCase() === name)) return segments.slice(0, -1).join('/');
    if (rule.markerFolder) {
        const markers = rule.markerFolder.map((m) => m.toLowerCase());
        const at = segments.slice(0, -1).findIndex((s) => markers.includes(s.toLowerCase()));
        if (at !== -1) return segments.slice(0, at).join('/');
    }
    return null;
}

function unitConditionsHold(rule: UnitRule, rels: readonly string[], rules: InstallRules): boolean {
    if (rule.anyExt && !rels.some((r) => rule.anyExt!.includes(extOf(r)))) return false;
    if (rule.onlyExt) {
        const meaningful = rels.filter((r) => !rules.docExtensions.has(extOf(r)));
        if (meaningful.length === 0 || !meaningful.every((r) => rule.onlyExt!.includes(extOf(r)))) return false;
    }
    return true;
}

/**
 * Applies the unit rules (a game's own mod-folder layouts): the shallowest folder holding a marker
 * is installed as a whole into the rule's target, as `<target>/<sub>/<folder name>/…`. A marker at
 * the top of the archive names the folder after the wrapper or the mod. Folders inside a known game
 * folder are left alone (the archive already says where they go).
 */
function planUnits(candidates: Candidate[], p: Planner, wrapper: string | null): { files: PlannedFile[]; rest: Candidate[] } {
    const files: PlannedFile[] = [];
    let rest = candidates;
    for (const rule of p.rules.units) {
        const folders = new Set<string>();
        for (const c of rest) {
            const folder = unitFolderOf(rule, c.rel);
            if (folder === null) continue;
            if (folder !== '' && rootFolder(firstSegment(folder), p)) continue;
            folders.add(folder);
        }
        // A unit at the top of the archive claims neither what is inside a known game folder (those
        // files say where they go) nor loose paks the rule's marker doesn't cover (they are pak mods).
        const inUnit = (rel: string, folder: string): boolean => {
            if (folder !== '') return startsWithFolder(rel, folder);
            if (rel.includes('/') && rootFolder(firstSegment(rel), p)) return false;
            return unitFolderOf(rule, rel) === '' || !p.rules.pakExtensions.has(extOf(rel));
        };
        // Shallowest first; a folder inside another unit belongs to that unit.
        const chosen: string[] = [];
        for (const folder of [...folders].sort((a, b) => a.length - b.length)) {
            if (chosen.some((outer) => (outer === '' ? !rootFolder(firstSegment(folder), p) : startsWithFolder(folder, outer)))) continue;
            const inside = rest.filter((c) => inUnit(c.rel, folder)).map((c) => (folder === '' ? c.rel : c.rel.slice(folder.length + 1)));
            if (unitConditionsHold(rule, inside, p.rules)) chosen.push(folder);
        }
        if (chosen.length === 0) continue;
        const next: Candidate[] = [];
        for (const c of rest) {
            const folder = chosen.find((f) => inUnit(c.rel, f));
            if (folder === undefined) {
                next.push(c);
                continue;
            }
            const name = folder === '' ? folderNameFor(wrapper ?? p.input.modName) : lastSegment(folder);
            const inner = folder === '' ? c.rel : c.rel.slice(folder.length + 1);
            files.push({ archivePath: c.archivePath, dest: joinRel(p.layout.dirs[rule.to], rule.sub, name, inner), target: rule.to, rule: rule.id });
        }
        rest = next;
    }
    return { files, rest };
}

function fallbackTarget(p: Planner): ResolvedTarget {
    return p.rules.fallback.find((f) => !f.fact || p.input.hints[f.fact])?.to ?? 'pakMods';
}

/** The target with the most files (the first one seen wins a tie), or the fallback. */
function majorityTarget(files: readonly PlannedFile[], p: Planner): ResolvedTarget {
    const counts = new Map<ResolvedTarget, number>();
    for (const file of files) counts.set(file.target, (counts.get(file.target) ?? 0) + 1);
    let target = fallbackTarget(p);
    let best = 0;
    for (const [candidate, n] of counts) {
        if (n > best) {
            best = n;
            target = candidate;
        }
    }
    return target;
}

function planGeneric(candidates: Candidate[], p: Planner, wrapper: string | null): PartialPlan {
    const { layout, rules } = p;
    const rels = candidates.map((c) => c.rel);
    const hasRootFolder = rels.some((r) => r.includes('/') && rootFolder(firstSegment(r), p));

    // DNA mods are recognised by their manifest before the generic rules (which would treat Mods/ as UE4SS).
    const dna = planDna(candidates, p, wrapper);
    if (dna) return dna;

    // A UE4SS mod packed without its Mods/ parent: Scripts/ (or dlls/) at the top.
    if (!hasRootFolder && hasUe4ssMarkerAtTop(rels)) {
        const modFolder = folderNameFor(wrapper ?? p.input.modName);
        const files = candidates.map((c) => ({
            archivePath: c.archivePath,
            dest: joinRel(layout.dirs.ue4ssMods, modFolder, c.rel),
            target: 'ue4ssMods' as const,
            rule: 'builtin:ue4ss-mod',
        }));
        return { target: 'ue4ssMods', files, skipped: [] };
    }

    const files: PlannedFile[] = [];
    const skipped: SkippedFile[] = [];
    // Folders (inside the archive) that hold a pak: config files beside a pak belong to that mod.
    const pakDirs = new Set(candidates.filter((c) => rules.pakExtensions.has(extOf(c.rel))).map((c) => dirOf(c.rel)));

    for (const c of candidates) {
        const ext = extOf(c.rel);
        const root = c.rel.includes('/') ? rootFolder(firstSegment(c.rel), p) : null;
        if (root) {
            if (c.sizeBytes === 0 && !rules.knownExtensions.has(ext)) {
                skipped.push({ path: c.archivePath, reason: 'Empty file' });
                continue;
            }
            const dest = remap(joinRel(root.dir, afterFirstSegment(c.rel)), layout);
            files.push({ archivePath: c.archivePath, dest, target: targetOfDest(dest, layout) ?? root.target, rule: root.rule });
            continue;
        }
        const facts = { rel: c.rel, ext, sizeBytes: c.sizeBytes, besidePak: pakDirs.has(dirOf(c.rel)), facts: p.input.hints };
        const rule = rules.files.find((r) => fileRuleMatches(r, facts));
        if (!rule) {
            const reason = rules.docExtensions.has(ext) ? 'Documentation file' : 'Not inside a recognised game folder';
            skipped.push({ path: c.archivePath, reason });
            continue;
        }
        const rel = rule.flatten ? lastSegment(c.rel) : c.rel;
        files.push({ archivePath: c.archivePath, dest: joinRel(layout.dirs[rule.to], rule.sub, rel), target: rule.to, rule: rule.id });
    }
    return { target: majorityTarget(files, p), files, skipped };
}

function planAuto(candidates: Candidate[], p: Planner, wrapper: string | null): PartialPlan {
    const units = planUnits(candidates, p, wrapper);
    if (units.files.length === 0) return planGeneric(candidates, p, wrapper);
    const rest = units.rest.length > 0 ? planGeneric(units.rest, p, wrapper) : { files: [], skipped: [] };
    const files = [...units.files, ...rest.files];
    return { target: majorityTarget(files, p), files, skipped: rest.skipped };
}

/** Loader kinds and framework ids the placed files need, in first-seen order. */
function needsOf(files: readonly PlannedFile[], p: Planner): string[] {
    const { rules } = p;
    const ruleNeeds = new Map<string, string>();
    for (const rule of [...rules.units, ...rules.files]) if (rule.needs) ruleNeeds.set(rule.id, rule.needs);
    const needs = new Set<string>();
    for (const file of files) {
        const byRule = ruleNeeds.get(file.rule);
        if (byRule) needs.add(byRule);
        const byTarget = rules.targetNeeds[targetOfDest(file.dest, p.layout) ?? file.target];
        if (byTarget) needs.add(byTarget);
    }
    return [...needs];
}

/**
 * Where to say an archive installs. Usually the plan's target, but an archive laid out like the game
 * (e.g. SB/Binaries/... and SB/Content/Paks/...) whose files all come from one top folder and land in
 * more than one place installs at that folder. Only for showing: the plan's target is what is stored.
 */
export function shownTarget(plan: InstallPlan, input: Pick<PlanInput, 'rules'>): ResolvedTarget {
    const rule = plan.files[0]?.rule;
    if (!rule?.startsWith('root:') || plan.files.some((f) => f.rule !== rule)) return plan.target;
    if (new Set(plan.files.map((f) => f.target)).size < 2) return plan.target;
    const rules = input.rules ?? UE_PROFILE;
    const key = rule.slice('root:'.length);
    if (key === 'project') return 'projectRoot';
    const to = Object.hasOwn(rules.roots, key) ? rules.roots[key] : undefined;
    if (!to) return plan.target;
    return to === 'platformBinaries' ? 'binaries' : to === 'dnaRoot' ? 'projectRoot' : to;
}

/** Decides where every file of an archive goes. */
export function planInstall(input: PlanInput): InstallPlan {
    const p: Planner = { input, layout: input.layout, rules: input.rules ?? UE_PROFILE };
    const skipped: SkippedFile[] = [];
    const files: ArchiveEntry[] = [];
    for (const entry of input.entries) {
        if (entry.isDirectory) continue;
        if (isJunk(entry.path, p.rules)) skipped.push({ path: entry.path, reason: 'System file' });
        else files.push(entry);
    }

    const { prefix, wrapper } = stripWrappers(
        files.map((f) => f.path),
        p,
    );
    const candidates: Candidate[] = [];
    for (const file of files) {
        if (!file.path.startsWith(prefix)) {
            skipped.push({ path: file.path, reason: "Outside the mod's folder" });
            continue;
        }
        candidates.push({ archivePath: file.path, rel: file.path.slice(prefix.length), sizeBytes: file.sizeBytes });
    }

    const plan = input.target === 'auto' ? planAuto(candidates, p, wrapper) : planExplicit(input.target, candidates, p, wrapper);

    // Two archive files must never land on the same path (Windows paths are case-insensitive).
    // DNA\Saved holds the player's settings and saves, and the app's own records and backups live in
    // the game root: a mod archive never writes over either.
    const saved = `${input.layout.dnaRoot}/Saved`;
    const seen = new Set<string>();
    const unique: PlannedFile[] = [];
    for (const file of plan.files) {
        if (startsWithFolder(file.dest, saved)) {
            plan.skipped.push({ path: file.archivePath, reason: "DNA's Saved folder holds your settings and saves; mods never write there" });
            continue;
        }
        if (isAppOwnedPath(file.dest)) {
            plan.skipped.push({ path: file.archivePath, reason: "This is one of UE Mod Hub's own files; mods never write there" });
            continue;
        }
        const key = file.dest.toLowerCase();
        if (seen.has(key)) {
            plan.skipped.push({ path: file.archivePath, reason: 'Another file in the archive has the same destination' });
            continue;
        }
        seen.add(key);
        unique.push(file);
    }
    return { target: plan.target, files: unique, skipped: [...skipped, ...plan.skipped], needs: needsOf(unique, p) };
}
