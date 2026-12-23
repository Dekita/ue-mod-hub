/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/catalog/loader.ts
* 
* Loads the game catalog from the per-game folders of the user's game-configs folder.
* 
* Electron-free and synchronous (a dozen small files).
* 
*   <root>/<key>/game.json + art + theme.css
* 
* The configs shipped with the app are not loaded from the app's own folder: they are copied into the
* user's folder (catalog/user-configs.ts, syncBuiltinConfigs), so every definition has source 'user'.
* Invalid configs never throw: the game is skipped and a problem is recorded.
* 
*/
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { GameArt, GameDefinition } from '@shared/types';
import { GAME_ART_HOST } from '../../base/app-scheme';
import {
    GAME_KEY_PATTERN,
    MAX_BACKGROUNDS,
    MAX_CONFIG_BYTES,
    MAX_IMAGE_BYTES,
    describeIssues,
    gameConfigSchema,
    withoutRetiredKeys,
    isImageFileName,
    isPlainFileName,
    toInstallRules,
    toVariants,
} from './schema';
import type { GameConfig } from './schema';
import { MAX_THEME_FILE_BYTES, parseThemeFile } from './theme-file';

export const CONFIG_FILE = 'game.json';
export const DEFAULT_THEME_FILE = 'theme.css';
/** Files copied into the user's folder so hand-written configs get docs and editor completion. */
export const SEEDED_FILES = ['README.md'] as const;

export interface ArtFile {
    /** Absolute path of the image. */
    path: string;
    contentType: string;
    sizeBytes: number;
    mtimeMs: number;
}

export interface CatalogProblem {
    gameKey: string | null;
    /** Absolute path of the file or folder the problem is about. */
    file: string;
    message: string;
    /** 'error': a game (or folder) was skipped. 'warning': the game loaded, without the part the problem is about. */
    severity: 'error' | 'warning';
}

export interface LoadedCatalog {
    games: GameDefinition[];
    /** gameKey → file name (as used in the art URL) → image. The only files the art route serves. */
    files: ReadonlyMap<string, ReadonlyMap<string, ArtFile>>;
    problems: CatalogProblem[];
}

const CONTENT_TYPES: Record<string, string> = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };
const CARD_FILE = /^card\.(webp|png|jpe?g)$/i;
const BACKGROUND_FILE = /^bg[^.]*\.(webp|png|jpe?g)$/i;
const IMAGE_ORDER = ['webp', 'png', 'jpg', 'jpeg'];

export function contentTypeFor(fileName: string): string | null {
    return CONTENT_TYPES[fileName.toLowerCase().split('.').pop() ?? ''] ?? null;
}

export function gameArtUrl(gameKey: string, fileName: string, mtimeMs: number): string {
    return `app://${GAME_ART_HOST}/${gameKey}/${encodeURIComponent(fileName)}?v=${Math.trunc(mtimeMs)}`;
}

interface Folder {
    dir: string;
    /** lower-cased name → actual name of each plain file in the folder. */
    entries: Map<string, string>;
}

interface ConfigResult {
    kind: 'absent' | 'invalid' | 'ok';
    config?: GameConfig;
    /** The parsed JSON before validation (keeps the order of keys, e.g. of the loaders). */
    raw?: unknown;
}

function listFolders(root: string, problems: CatalogProblem[]): Map<string, Folder> {
    const folders = new Map<string, Folder>();
    let dirents;
    try {
        dirents = readdirSync(root, { withFileTypes: true });
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') problems.push({ gameKey: null, file: root, message: `could not read the folder: ${String(error)}`, severity: 'error' });
        return folders;
    }
    for (const dirent of dirents) {
        if (!dirent.isDirectory() || dirent.name.startsWith('.')) continue;
        const dir = join(root, dirent.name);
        if (!GAME_KEY_PATTERN.test(dirent.name)) {
            problems.push({
                gameKey: null,
                file: dir,
                message: `folder name "${dirent.name}" is not a valid game key (lower-case letters, digits and "-", up to 40 characters)`,
                severity: 'error',
            });
            continue;
        }
        const entries = new Map<string, string>();
        try {
            for (const file of readdirSync(dir, { withFileTypes: true })) {
                if (file.isFile() && isPlainFileName(file.name)) entries.set(file.name.toLowerCase(), file.name);
            }
        } catch (error) {
            problems.push({ gameKey: dirent.name, file: dir, message: `could not read the folder: ${String(error)}`, severity: 'error' });
            continue;
        }
        folders.set(dirent.name, { dir, entries });
    }
    return folders;
}

function readConfig(key: string, folder: Folder, problems: CatalogProblem[]): ConfigResult {
    const name = folder.entries.get(CONFIG_FILE);
    if (!name) return { kind: 'absent' };
    const file = join(folder.dir, name);
    const fail = (message: string): ConfigResult => {
        problems.push({ gameKey: key, file, message, severity: 'error' });
        return { kind: 'invalid' };
    };
    let text: string;
    try {
        if (statSync(file).size > MAX_CONFIG_BYTES) return fail(`${key}/${CONFIG_FILE}: file is too large`);
        text = readFileSync(file, 'utf8').replace(/^﻿/, '');
    } catch (error) {
        return fail(`${key}/${CONFIG_FILE}: could not be read (${String(error)})`);
    }
    let json: unknown;
    try {
        json = JSON.parse(text);
    } catch (error) {
        return fail(`${key}/${CONFIG_FILE}: is not valid JSON (${error instanceof Error ? error.message : String(error)})`);
    }
    const parsed = gameConfigSchema.safeParse(withoutRetiredKeys(json));
    if (!parsed.success) return fail(`${key}/${CONFIG_FILE}: ${describeIssues(parsed.error).slice(0, 5).join('; ')}`);
    return { kind: 'ok', config: parsed.data, raw: json };
}

function discoverCard(folder: Folder): string | null {
    const cards = [...folder.entries.values()].filter((name) => CARD_FILE.test(name));
    cards.sort((a, b) => IMAGE_ORDER.indexOf(a.split('.').pop()!.toLowerCase()) - IMAGE_ORDER.indexOf(b.split('.').pop()!.toLowerCase()));
    return cards[0] ?? null;
}

function discoverBackgrounds(folder: Folder): string[] {
    return [...folder.entries.values()]
        .filter((name) => BACKGROUND_FILE.test(name))
        .sort((a, b) => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' }));
}

class GameAssembler {
    readonly files = new Map<string, ArtFile>();

    constructor(
        private readonly key: string,
        private readonly folder: Folder,
        private readonly problems: CatalogProblem[],
    ) {}

    private problem(file: string, message: string): void {
        this.problems.push({ gameKey: this.key, file, message: `${this.key}: ${message}`, severity: 'warning' });
    }

    /** Absolute path of a file of the folder by name (any case). */
    resolve(name: string): { path: string; name: string } | null {
        const actual = this.folder.entries.get(name.toLowerCase());
        return actual ? { path: join(this.folder.dir, actual), name: actual } : null;
    }

    private folderDir(): string {
        return this.folder.dir;
    }

    /** Registers an image for the art route and returns its URL, or null (with a problem) when unusable. */
    image(name: string): string | null {
        if (!isImageFileName(name)) {
            this.problem(this.folderDir(), `"${name}" is not a webp/png/jpg/jpeg file name`);
            return null;
        }
        const found = this.resolve(name);
        if (!found) {
            this.problem(this.folderDir(), `image "${name}" was not found`);
            return null;
        }
        let stat;
        try {
            stat = statSync(found.path);
        } catch (error) {
            this.problem(found.path, `image "${name}" could not be read (${String(error)})`);
            return null;
        }
        if (stat.size > MAX_IMAGE_BYTES) {
            this.problem(found.path, `image "${found.name}" is larger than ${MAX_IMAGE_BYTES / 1024 / 1024} MB`);
            return null;
        }
        this.files.set(found.name, { path: found.path, contentType: contentTypeFor(found.name)!, sizeBytes: stat.size, mtimeMs: stat.mtimeMs });
        return gameArtUrl(this.key, found.name, stat.mtimeMs);
    }

    art(config: GameConfig): GameArt {
        const cardName = config.art?.card !== undefined ? config.art.card : discoverCard(this.folder);
        let backgroundNames = config.art?.backgrounds ?? discoverBackgrounds(this.folder);
        if (backgroundNames.length > MAX_BACKGROUNDS) {
            this.problem(this.folderDir(), `only the first ${MAX_BACKGROUNDS} backgrounds are used`);
            backgroundNames = backgroundNames.slice(0, MAX_BACKGROUNDS);
        }
        const card = cardName ? this.image(cardName) : null;
        const backgrounds = backgroundNames.map((name) => this.image(name)).filter((url): url is string => url !== null);
        return { card, backgrounds };
    }

    /** theme.css of the folder, if any. */
    themeVars(): Record<string, string> | null {
        const found = this.resolve(DEFAULT_THEME_FILE);
        if (!found) return null;
        let text: string;
        try {
            if (statSync(found.path).size > MAX_THEME_FILE_BYTES) {
                this.problem(found.path, `theme file "${found.name}" is larger than ${MAX_THEME_FILE_BYTES / 1024} KB`);
                return null;
            }
            text = readFileSync(found.path, 'utf8');
        } catch (error) {
            this.problem(found.path, `theme file "${found.name}" could not be read (${String(error)})`);
            return null;
        }
        const { vars } = parseThemeFile(text);
        if (Object.keys(vars).length === 0) {
            this.problem(found.path, `theme file "${found.name}" has no usable colours (expected lines like "--dek-body-color: #050a1e;")`);
            return null;
        }
        return vars;
    }
}

/** Scans the folder and validates every config. Never throws for bad content; see `problems`. */
export function loadGameCatalog(root: string): LoadedCatalog {
    const problems: CatalogProblem[] = [];
    const games: GameDefinition[] = [];
    const files = new Map<string, Map<string, ArtFile>>();

    for (const [key, folder] of listFolders(root, problems)) {
        const read = readConfig(key, folder, problems);
        if (read.kind === 'absent') problems.push({ gameKey: key, file: folder.dir, message: `${key}: the folder has no ${CONFIG_FILE}, so it is not a game`, severity: 'error' });
        if (read.kind !== 'ok') continue;
        const config = read.config!;

        const assembler = new GameAssembler(key, folder, problems);
        const definition: GameDefinition = {
            key,
            name: config.name,
            nexusSlug: config.nexusSlug ?? null,
            variants: toVariants(config, read.raw),
            description: config.description || null,
            source: 'user',
            art: assembler.art(config),
            themeVars: assembler.themeVars(),
        };
        if (config.appNexusModId !== undefined) definition.appNexusModId = config.appNexusModId;
        const install = toInstallRules(config);
        if (install) definition.install = install;
        games.push(definition);
        files.set(key, assembler.files);
    }

    games.sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
    return { games, files, problems };
}

/** Short human summary of the first problems, for an error message. */
export function summarizeProblems(problems: readonly CatalogProblem[], max = 3): string {
    const shown = problems.slice(0, max).map((p) => p.message);
    const more = problems.length > max ? ` (and ${problems.length - max} more, see the app log)` : '';
    return `Some game configs have problems: ${shown.join(' | ')}${more}`;
}

/** Creates the user's game-configs folder and refreshes the README and schema copied into it. Never throws. */
export function seedUserConfigsDir(builtinRoot: string, userRoot: string): void {
    try {
        mkdirSync(userRoot, { recursive: true });
        for (const name of SEEDED_FILES) {
            const from = join(builtinRoot, name);
            const to = join(userRoot, name);
            if (!existsSync(from)) continue;
            if (existsSync(to) && readFileSync(to).equals(readFileSync(from))) continue;
            copyFileSync(from, to);
        }
    } catch {
        // Read-only profile or similar: the app works without the seeded copies.
    }
}
