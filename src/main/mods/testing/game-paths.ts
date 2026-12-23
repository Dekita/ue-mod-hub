/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/testing/game-paths.ts
* 
* Builds resolved game paths of a Steam-layout Unreal game for tests, by the rule of games/game-paths.ts
* (nothing is written; where UE4SS is, is looked up on disk).
* 
*/
import { statSync } from 'node:fs';
import { join } from 'node:path';
import type { GamePaths } from '../../core';

export interface GamePathsOptions {
    /** Install folder. Default X:\\Games\\Palworld. */
    root?: string;
    /** Unreal project folder name. Default "Pal". */
    projectRoot?: string;
    /** Launcher exe name. Default Palworld.exe. */
    exe?: string;
    /**
     * UE4SS in <binaries>/ue4ss (newer builds, true) or the binaries folder (false), whatever is on disk.
     * Not given: decided as buildGamePaths does, by where UE4SS.dll (else a settings file) is.
     */
    nestedUe4ss?: boolean;
    /** Xbox layout: WinGDK binaries. */
    xbox?: boolean;
}

const isFileSync = (path: string): boolean => {
    try {
        return statSync(path).isFile();
    } catch {
        return false;
    }
};

/** Resolved paths of a Steam-layout Unreal game, for tests. */
export function gamePaths(options: GamePathsOptions = {}): GamePaths {
    const root = options.root ?? join('X:', 'Games', 'Palworld');
    const project = join(root, options.projectRoot ?? 'Pal');
    const binaries = join(project, 'Binaries', options.xbox ? 'WinGDK' : 'Win64');
    const content = join(project, 'Content');
    const paks = join(content, 'Paks');
    const nested = join(binaries, 'ue4ss');
    // The rule of buildGamePaths: where UE4SS.dll is decides it; without one, where a settings file was left.
    const found = isFileSync(join(nested, 'UE4SS.dll')) || (!isFileSync(join(binaries, 'UE4SS.dll')) && isFileSync(join(nested, 'UE4SS-settings.ini')));
    const ue4ssRoot = (options.nestedUe4ss ?? found) ? nested : binaries;
    return {
        root,
        exe: join(root, options.exe ?? 'Palworld.exe'),
        project,
        binaries,
        content,
        paks,
        pakMods: join(paks, '~mods'),
        logicMods: join(paks, 'LogicMods'),
        movies: join(content, 'Movies'),
        splash: join(content, 'Splash'),
        ue4ssRoot,
        ue4ssMods: join(ue4ssRoot, 'Mods'),
        dnaRoot: join(project, 'DNA'),
        dnaMods: join(project, 'DNA', 'Mods'),
        dnaPatches: join(project, 'DNA', 'Patches'),
    };
}
