/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/plan/layout.ts
* 
* Describes where each install target folder is inside one game, relative to its install dir,
* as the planner and the manifest import use it.
* 
*/
import { relative } from 'node:path';
import type { GamePaths } from '../../core';
import type { ResolvedTarget } from './rule-engine';
import { toSlash } from '@shared/rel-path';

/** Folder of every install target, relative to the game install dir, forward slashes ('' = the install dir). */
export interface InstallLayout {
    /** Unreal project folder name, e.g. "Pal". */
    projectRoot: string;
    dirs: Record<ResolvedTarget, string>;
    /** <project>/Binaries/Win64 (or WinGDK on Xbox). */
    platformBinaries: string;
    /** <project>/DNA, the DNA:UE loader's folder. */
    dnaRoot: string;
    /** The game supports DNA:UE: folders with a DNA manifest are installed as DNA mods. */
    dnaSupported: boolean;
}

/** Builds the layout from a resolved game's absolute paths. */
export function layoutFromPaths(paths: GamePaths, projectRoot: string, options: { dnaSupported?: boolean } = {}): InstallLayout {
    const rel = (abs: string): string => toSlash(relative(paths.root, abs));
    const platformBinaries = rel(paths.binaries);
    return {
        projectRoot,
        platformBinaries,
        dnaRoot: rel(paths.dnaRoot),
        dnaSupported: options.dnaSupported ?? false,
        dirs: {
            gameRoot: '',
            projectRoot: rel(paths.project),
            binaries: platformBinaries.slice(0, platformBinaries.lastIndexOf('/')),
            content: rel(paths.content),
            paks: rel(paths.paks),
            pakMods: rel(paths.pakMods),
            logicMods: rel(paths.logicMods),
            ue4ssMods: rel(paths.ue4ssMods),
            dnaMods: rel(paths.dnaMods),
            dnaPatches: rel(paths.dnaPatches),
            movies: rel(paths.movies),
            splash: rel(paths.splash),
        },
    };
}
