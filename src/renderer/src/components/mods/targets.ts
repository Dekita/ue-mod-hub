/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/targets.ts
* 
* Lists the mod install targets and resolves and labels them for the target selector.
* 
*/
import type { InstallTarget, ModloaderKind, RevealTarget } from '@shared/types';
import type { TFunction } from '@/i18n';

export type ResolvedTarget = Exclude<InstallTarget, 'auto'>;

/** Every install target, in the order the selector shows them (most common first). */
export const INSTALL_TARGETS: readonly InstallTarget[] = [
    'auto',
    'pakMods',
    'logicMods',
    'ue4ssMods',
    'dnaMods',
    'dnaPatches',
    'paks',
    'content',
    'binaries',
    'projectRoot',
    'gameRoot',
    'movies',
    'splash',
];

/**
 * Folder of each target relative to the game's install folder. `{project}` is the Unreal project
 * folder (e.g. "Pal"); UE4SS mods live next to the loader, which may sit in a nested "ue4ss" folder.
 */
const TARGET_PATHS: Record<ResolvedTarget, string> = {
    gameRoot: '.',
    projectRoot: '{project}',
    binaries: '{project}/Binaries/Win64',
    content: '{project}/Content',
    paks: '{project}/Content/Paks',
    pakMods: '{project}/Content/Paks/~mods',
    logicMods: '{project}/Content/Paks/LogicMods',
    ue4ssMods: '{project}/Binaries/Win64/(ue4ss/)Mods',
    dnaMods: '{project}/DNA/Mods',
    dnaPatches: '{project}/DNA/Patches',
    movies: '{project}/Content/Movies',
    splash: '{project}/Content/Splash',
};

/** Display path hint for a target, e.g. "…/Content/Paks/~mods". */
export function targetPathHint(target: ResolvedTarget): string {
    const path = TARGET_PATHS[target];
    if (path === '.') return '';
    return path.replace('{project}', '…');
}

/** Which folder "Show in folder" opens for a mod installed to `target`. */
export function revealTargetFor(gameId: string, target: ResolvedTarget): RevealTarget {
    if (target === 'pakMods') return { kind: 'pakMods', gameId };
    if (target === 'ue4ssMods') return { kind: 'ue4ss', gameId };
    return { kind: 'game', gameId };
}

/** Targets the picker offers for a game: the DNA folders only when the game supports DNA. */
export function installTargetsFor(loaders: readonly ModloaderKind[]): InstallTarget[] {
    const dna = loaders.includes('dna');
    return INSTALL_TARGETS.filter((target) => dna || (target !== 'dnaMods' && target !== 'dnaPatches'));
}

/** Human label for an install target, e.g. "Pak mods (~mods)". */
export function targetLabel(t: TFunction, target: InstallTarget): string {
    return t(`mods.targets.${target}.label`);
}

/** One-line explanation of what goes into a target. */
export function targetDescription(t: TFunction, target: InstallTarget): string {
    return t(`mods.targets.${target}.desc`);
}
