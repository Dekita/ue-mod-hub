import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { GameDefinition, Platform, PlatformTarget, Variant } from '@shared/types';
import type { GamePaths } from '../core';

export const PLATFORM_ORDER: readonly Platform[] = ['epic', 'steam', 'xbox'];
/** Demo first: demo targets carry a pathPattern that tells them apart from the full game. */
export const VARIANT_ORDER: readonly Variant[] = ['demo', 'game', 'server'];

export async function isFile(path: string): Promise<boolean> {
    try {
        return (await stat(path)).isFile();
    } catch {
        return false;
    }
}

export async function isDirectory(path: string): Promise<boolean> {
    try {
        return (await stat(path)).isDirectory();
    } catch {
        return false;
    }
}

export function binariesFolder(platform: Platform): string {
    return platform === 'xbox' ? 'WinGDK' : 'Win64';
}

export function exePath(root: string, target: PlatformTarget): string {
    return join(root, `${target.exe}.exe`);
}

export function matchesPathPattern(root: string, pattern: string | undefined): boolean {
    if (!pattern) return true;
    try {
        return new RegExp(pattern, 'i').test(root.replace(/\\/g, '/'));
    } catch {
        return false;
    }
}

/** True when `root` looks like an install of `target` on `platform` (port of the old validateGamePath checks). */
export async function validateTarget(root: string, platform: Platform, target: PlatformTarget): Promise<boolean> {
    if (!(await isFile(exePath(root, target)))) return false;
    if (!matchesPathPattern(root, target.pathPattern)) return false;
    if (platform === 'epic' && !(await isDirectory(join(root, '.egstore')))) return false;
    if (platform === 'xbox' && !(await isDirectory(join(root, target.projectRoot, 'Binaries', 'WinGDK')))) return false;
    return true;
}

export async function buildGamePaths(root: string, platform: Platform, target: PlatformTarget): Promise<GamePaths> {
    const project = join(root, target.projectRoot);
    const binaries = join(project, 'Binaries', binariesFolder(platform));
    const content = join(project, 'Content');
    const paks = join(content, 'Paks');
    const nested = join(binaries, 'ue4ss');
    const ue4ssRoot = (await isFile(join(nested, 'UE4SS-settings.ini'))) ? nested : binaries;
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

/**
 * The target for a platform. The catalog lists Steam layouts only for games that are also sold on
 * Epic; an Epic install has the same files, so the Steam target stands in (without the Steam app id).
 */
export function targetFor(definition: GameDefinition, variant: Variant, platform: Platform): PlatformTarget | null {
    const platforms = definition.variants[variant]?.platforms;
    const direct = platforms?.[platform];
    if (direct) return direct;
    if (platform === 'epic' && platforms?.steam) return { ...platforms.steam, appId: null, launchViaStore: false };
    return null;
}

export interface CatalogMatch {
    definition: GameDefinition;
    platform: Platform;
    variant: Variant;
    target: PlatformTarget;
}

/** Finds the catalog game installed in `root`, if any. */
export async function matchCatalog(root: string, catalog: readonly GameDefinition[], platforms = PLATFORM_ORDER): Promise<CatalogMatch | null> {
    for (const definition of catalog) {
        for (const platform of platforms) {
            for (const variant of VARIANT_ORDER) {
                const target = targetFor(definition, variant, platform);
                if (!target) continue;
                if (await validateTarget(root, platform, target)) return { definition, platform, variant, target };
            }
        }
    }
    return null;
}

const HELPER_EXE = /unins|crash|redist|setup|vc_?redist|dxsetup|ue4prereq|launcher|cefsubprocess/i;

export interface CustomLayout {
    platform: Platform;
    projectRoot: string;
    /** Relative to root, without ".exe". */
    exe: string;
}

async function exesIn(dir: string): Promise<string[]> {
    try {
        const entries = await readdir(dir, { withFileTypes: true });
        return entries.filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.exe')).map((e) => e.name.slice(0, -4));
    } catch {
        return [];
    }
}

/**
 * Detects a generic Unreal install: `<Project>/Binaries/Win64` + `<Project>/Content/Paks`, with the game
 * exe in the root (named after the project, else the only non-helper exe), else the project's shipping exe.
 */
export async function detectCustomLayout(root: string): Promise<CustomLayout | null> {
    let entries;
    try {
        entries = await readdir(root, { withFileTypes: true });
    } catch {
        return null;
    }
    const rootExes = (await exesIn(root)).filter((name) => !HELPER_EXE.test(name));
    const platform: Platform = (await isDirectory(join(root, '.egstore'))) ? 'epic' : 'steam';

    for (const entry of entries) {
        if (!entry.isDirectory() || entry.name === 'Engine' || entry.name.startsWith('.')) continue;
        const project = entry.name;
        const binaries = join(root, project, 'Binaries', 'Win64');
        if (!(await isDirectory(binaries)) || !(await isDirectory(join(root, project, 'Content', 'Paks')))) continue;

        const named = rootExes.find((name) => name.toLowerCase() === project.toLowerCase());
        if (named) return { platform, projectRoot: project, exe: named };
        const only = rootExes.length === 1 ? rootExes[0] : undefined;
        if (only) return { platform, projectRoot: project, exe: only };
        const shipping = (await exesIn(binaries)).find((name) => /-Shipping$/i.test(name));
        if (shipping) return { platform, projectRoot: project, exe: `${project}/Binaries/Win64/${shipping}` };
    }
    return null;
}
