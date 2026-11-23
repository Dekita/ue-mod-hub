import { execFile } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import type { GameDefinition, Platform, Variant } from '@shared/types';
import type { Logger } from '../core';
import { matchCatalog, validateTarget, VARIANT_ORDER } from './validate';
import { parseVdf, vdfGet, vdfObject, vdfString } from './vdf';

export interface FoundInstall {
    definition: GameDefinition;
    platform: Platform;
    variant: Variant;
    path: string;
}

/** Runs a program without a shell and resolves its stdout. */
export type RunProgram = (file: string, args: string[]) => Promise<string>;

export const runProgram: RunProgram = (file, args) =>
    new Promise((resolvePromise, reject) => {
        execFile(file, args, { windowsHide: true, timeout: 10_000, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
            if (error) reject(error);
            else resolvePromise(stdout);
        });
    });

const STEAM_KEYS: [key: string, value: string][] = [
    ['HKLM\\SOFTWARE\\Wow6432Node\\Valve\\Steam', 'InstallPath'],
    ['HKLM\\SOFTWARE\\Valve\\Steam', 'InstallPath'],
    ['HKCU\\Software\\Valve\\Steam', 'SteamPath'],
];

/** Extracts a REG_SZ value from `reg query <key> /v <name>` output. */
export function parseRegQueryValue(output: string, name: string): string | null {
    for (const line of output.split(/\r?\n/)) {
        const match = /^\s*(.+?)\s+REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/.exec(line);
        if (match && match[1]?.toLowerCase() === name.toLowerCase() && match[2]) return match[2];
    }
    return null;
}

export async function findSteamPath(run: RunProgram): Promise<string | null> {
    for (const [key, value] of STEAM_KEYS) {
        try {
            const found = parseRegQueryValue(await run('reg', ['query', key, '/v', value]), value);
            if (found) return resolve(found);
        } catch {
            // key absent: try the next one
        }
    }
    return null;
}

/** Library roots listed in libraryfolders.vdf (both the current and the pre-2021 format). */
export function parseLibraryFolders(text: string): string[] {
    const root = vdfObject(vdfGet(parseVdf(text), 'libraryfolders'));
    if (!root) return [];
    const paths: string[] = [];
    for (const [key, value] of Object.entries(root)) {
        if (!/^\d+$/.test(key)) continue;
        const path = typeof value === 'string' ? value : vdfString(vdfGet(value, 'path'));
        if (path) paths.push(path);
    }
    return paths;
}

export function parseAppManifestInstallDir(text: string): string | null {
    const state = vdfObject(vdfGet(parseVdf(text), 'AppState'));
    const dir = vdfString(vdfGet(state, 'installdir'));
    // installdir is a single folder name; anything path-like is ignored.
    return dir && !/[\\/]|^\.\.?$/.test(dir) ? dir : null;
}

export async function steamLibraries(steamPath: string): Promise<string[]> {
    const libraries = [steamPath];
    try {
        libraries.push(...parseLibraryFolders(await readFile(join(steamPath, 'steamapps', 'libraryfolders.vdf'), 'utf8')));
    } catch {
        // no library file: only the main library
    }
    const seen = new Set<string>();
    return libraries.map((p) => resolve(p)).filter((p) => !seen.has(p.toLowerCase()) && seen.add(p.toLowerCase()));
}

export async function detectSteamGames(catalog: readonly GameDefinition[], libraries: string[], logger: Logger): Promise<FoundInstall[]> {
    const found: FoundInstall[] = [];
    for (const definition of catalog) {
        for (const variant of VARIANT_ORDER) {
            const target = definition.variants[variant]?.platforms.steam;
            if (!target?.appId) continue;
            for (const library of libraries) {
                let installDir: string | null;
                try {
                    installDir = parseAppManifestInstallDir(await readFile(join(library, 'steamapps', `appmanifest_${target.appId}.acf`), 'utf8'));
                } catch {
                    continue;
                }
                if (!installDir) continue;
                const path = join(library, 'steamapps', 'common', installDir);
                if (await validateTarget(path, 'steam', target)) {
                    found.push({ definition, platform: 'steam', variant, path });
                    break;
                }
                logger.debug(`steam manifest for ${definition.key} points to ${path}, which does not validate`);
            }
        }
    }
    return found;
}

export const EPIC_MANIFEST_DIR = 'C:\\ProgramData\\Epic\\EpicGamesLauncher\\Data\\Manifests';

const epicManifestSchema = z.object({ InstallLocation: z.string().min(1) });

export async function detectEpicGames(catalog: readonly GameDefinition[], manifestDir: string): Promise<FoundInstall[]> {
    let files: string[];
    try {
        files = (await readdir(manifestDir)).filter((name) => name.toLowerCase().endsWith('.item'));
    } catch {
        return [];
    }
    const found: FoundInstall[] = [];
    for (const file of files) {
        try {
            const manifest = epicManifestSchema.safeParse(JSON.parse(await readFile(join(manifestDir, file), 'utf8')));
            if (!manifest.success) continue;
            const path = resolve(manifest.data.InstallLocation);
            const match = await matchCatalog(path, catalog, ['epic']);
            if (match) found.push({ definition: match.definition, platform: 'epic', variant: match.variant, path });
        } catch {
            // unreadable manifest: skip
        }
    }
    return found;
}

/** Scans Steam and Epic libraries (Windows only; [] elsewhere or on any failure). */
export async function detectInstalledGames(
    catalog: readonly GameDefinition[],
    logger: Logger,
    options: { platform?: NodeJS.Platform; run?: RunProgram; epicManifestDir?: string } = {},
): Promise<FoundInstall[]> {
    if ((options.platform ?? process.platform) !== 'win32') return [];
    const results: FoundInstall[] = [];
    try {
        const steamPath = await findSteamPath(options.run ?? runProgram);
        if (steamPath) results.push(...(await detectSteamGames(catalog, await steamLibraries(steamPath), logger)));
    } catch (error) {
        logger.warn('steam detection failed', error);
    }
    try {
        results.push(...(await detectEpicGames(catalog, options.epicManifestDir ?? EPIC_MANIFEST_DIR)));
    } catch (error) {
        logger.warn('epic detection failed', error);
    }
    return results;
}
