/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/plan/rule-engine.ts
* 
* Interprets install rules by matching globs and merging a game's rules over the built-in Unreal
* profile.
* 
* The small interpreter behind the install rules: the rule shapes, glob matching and merging a
* game's own rules over the built-in Unreal profile. Pure (no fs).
* 
* Rules only pick a known install target plus a plain sub-folder, never a raw path, so a game
* config can't send files outside the game folder (placement re-checks every path anyway).
* 
*/
import type { GameInstallRules, InstallFact, InstallFileRule, InstallFramework, InstallTarget, InstallUnitRule } from '@shared/types';

export { FACT_NAMES, LOADER_NEEDS, isPlainSubPath } from '@shared/install-rules';

export type ResolvedTarget = Exclude<InstallTarget, 'auto'>;
export type FactName = InstallFact;
export type FileRule = InstallFileRule;
export type UnitRule = InstallUnitRule;
export type Framework = InstallFramework;

/** Facts about an archive that code works out (by reading files) and rules can match on. */
export type ArchiveFacts = Record<FactName, boolean>;

/** Where a known top-level folder of an archive goes: a target, or one of the layout's special folders. */
export type RootTo = ResolvedTarget | 'platformBinaries' | 'dnaRoot';

export interface InstallRules {
    junkNames: readonly string[];
    junkFolders: readonly string[];
    junkGlobs: readonly string[];
    /** Lower-case top-level folder name → where its content goes. */
    roots: Readonly<Record<string, RootTo>>;
    units: readonly UnitRule[];
    files: readonly FileRule[];
    /** Target of an archive with nothing placed, or a tie: the first entry whose fact holds. */
    fallback: readonly { fact?: FactName; to: ResolvedTarget }[];
    /** What files placed in a target need (`null` = nothing). */
    targetNeeds: Readonly<Partial<Record<ResolvedTarget, string | null>>>;
    frameworks: Readonly<Record<string, Framework>>;
    /** File types accepted inside a known game folder even when empty. */
    knownExtensions: ReadonlySet<string>;
    pakExtensions: ReadonlySet<string>;
    docExtensions: ReadonlySet<string>;
}

/**
 * The game's rules come first (they are more specific), then the built-in ones. Root folders and
 * target needs of the game replace the built-in entries with the same name.
 */
export function mergeRules(base: InstallRules, game: GameInstallRules | null | undefined): InstallRules {
    if (!game) return base;
    const roots: Record<string, RootTo> = { ...base.roots };
    for (const [name, to] of Object.entries(game.roots ?? {})) roots[name.toLowerCase()] = to;
    return {
        ...base,
        junkGlobs: [...(game.junk ?? []), ...base.junkGlobs],
        roots,
        units: [...(game.units ?? []), ...base.units],
        files: [...(game.files ?? []), ...base.files],
        targetNeeds: { ...base.targetNeeds, ...game.targetNeeds },
        frameworks: { ...base.frameworks, ...game.frameworks },
    };
}

type GlobToken = { kind: 'literal'; char: string } | { kind: 'one' | 'name' | 'any' | 'folders' };

const globCache = new Map<string, GlobToken[]>();

/**
 * The parts of a glob, on forward-slash paths: `**` any run of characters ("any"), `**\/` any number
 * of folders, none included ("folders"), `*` anything inside one name ("name"), `?` one character
 * of a name ("one").
 */
function globTokens(glob: string): GlobToken[] {
    const cached = globCache.get(glob);
    if (cached) return cached;
    const tokens: GlobToken[] = [];
    for (let i = 0; i < glob.length; i++) {
        const ch = glob[i] as string;
        if (ch === '*' && glob[i + 1] === '*') {
            const slash = glob[i + 2] === '/';
            tokens.push({ kind: slash ? 'folders' : 'any' });
            i += slash ? 2 : 1;
        } else if (ch === '*') tokens.push({ kind: 'name' });
        else if (ch === '?') tokens.push({ kind: 'one' });
        else tokens.push({ kind: 'literal', char: ch.toLowerCase() });
    }
    globCache.set(glob, tokens);
    return tokens;
}

/**
 * True when the whole of `path` matches `glob`, ignoring case. The globs come from game configs,
 * which anyone can write, so this is not a regular expression: every position the glob could be at
 * is followed at once, and the time is never more than (length of the glob) x (length of the path).
 */
export function matchesGlob(glob: string, path: string): boolean {
    const tokens = globTokens(glob);
    const end = tokens.length;
    // Marks `from` and every position reachable from it without reading a character.
    const reach = (set: Uint8Array, from: number): void => {
        for (let i = from; i <= end && set[i] === 0; i++) {
            set[i] = 1;
            const kind = tokens[i]?.kind;
            if (kind !== 'name' && kind !== 'any' && kind !== 'folders') break;
        }
    };
    let current = new Uint8Array(end + 1);
    reach(current, 0);
    for (const raw of path) {
        const ch = raw.toLowerCase();
        const next = new Uint8Array(end + 1);
        let alive = false;
        for (let i = 0; i < end; i++) {
            if (current[i] === 0) continue;
            const token = tokens[i] as GlobToken;
            if (token.kind === 'literal') {
                if (token.char === ch) reach(next, i + 1);
            } else if (token.kind === 'one') {
                if (ch !== '/') reach(next, i + 1);
            } else if (token.kind === 'name') {
                if (ch !== '/') reach(next, i);
            } else if (token.kind === 'any') {
                reach(next, i);
            } else {
                // Inside the folders: any character goes on, and a slash may end them.
                next[i] = 1;
                if (ch === '/') reach(next, i + 1);
            }
        }
        for (let i = 0; i <= end; i++) if (next[i] === 1) alive = true;
        if (!alive) return false;
        current = next;
    }
    return current[end] === 1;
}


/** Everything a file rule tests, worked out once per file by the planner. */
export interface FileFacts {
    rel: string;
    ext: string;
    sizeBytes: number;
    besidePak: boolean;
    facts: ArchiveFacts;
}

export function fileRuleMatches(rule: FileRule, file: FileFacts): boolean {
    if (rule.ext && !rule.ext.includes(file.ext)) return false;
    if (rule.match && !matchesGlob(rule.match, file.rel)) return false;
    if (rule.fact && !file.facts[rule.fact]) return false;
    if (rule.besidePak && !file.besidePak) return false;
    if (rule.nonEmpty && file.sizeBytes === 0) return false;
    return true;
}
