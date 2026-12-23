/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/game-paths.ts
* 
* Builds the resolved folder and executable paths of an installed game for a platform target.
* 
* Where things are inside an Unreal game's install folder (shared by games, modloader and mods).
* 
*/
import { join } from 'node:path';
import type { Platform, PlatformTarget } from '@shared/types';
import type { GamePaths } from '../core';
import { isFile } from '../base/fs';

export function binariesFolder(platform: Platform): string {
    return platform === 'xbox' ? 'WinGDK' : 'Win64';
}

export function exePath(root: string, target: PlatformTarget): string {
    return join(root, `${target.exe}.exe`);
}

/** Absolute paths of an install; UE4SS may live in <binaries>/ue4ss (newer builds) or the binaries folder. */
export async function buildGamePaths(root: string, platform: Platform, target: PlatformTarget): Promise<GamePaths> {
    const project = join(root, target.projectRoot);
    const binaries = join(project, 'Binaries', binariesFolder(platform));
    const content = join(project, 'Content');
    const paks = join(content, 'Paks');
    const nested = join(binaries, 'ue4ss');
    // Where UE4SS.dll is decides it; without one (not installed), where a settings file was left.
    const ue4ssRoot = (await isFile(join(nested, 'UE4SS.dll')))
        ? nested
        : (await isFile(join(binaries, 'UE4SS.dll')))
          ? binaries
          : (await isFile(join(nested, 'UE4SS-settings.ini')))
            ? nested
            : binaries;
    const dnaRoot = join(project, 'DNA');
    return {
        dnaRoot,
        dnaMods: join(dnaRoot, 'Mods'),
        dnaPatches: join(dnaRoot, 'Patches'),
        root,
        exe: exePath(root, target),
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
    };
}
