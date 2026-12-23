/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/configs.ts
*
* The game-config commands behind Settings and setup: make a config for a game folder, edit one,
* add or remove its pictures, install one from an archive, export one the user made, and delete one.
* Every change rescans the catalog. Configs live in the user's folder (<userData>/games/<key>).
*
*/
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { AppError } from '@shared/errors';
import type { ArchiveEntry, DroppedArchiveKind, GameArt, GameConfigArchiveInfo, GameConfigDraft, GameConfigEditable, GameConfigFolder } from '@shared/types';
import type { Core } from '../core';
import { createZip } from '../archive/sevenzip';
import { folderFromInput, isDirectory } from '../base/fs';
import { CONFIG_FILE } from './catalog/loader';
import { GAME_KEY_PATTERN } from './catalog/schema';
import {
    addImage,
    configDownloads,
    configPrefix,
    draftFromFolder,
    exportableFiles,
    extractConfigArchive,
    freeKey,
    installExtractedConfig,
    installedConfigName,
    keyFromName,
    newDraft,
    readCreatedKeys,
    removeImage,
    saveDraft,
    writeCreatedKeys,
} from './catalog/user-configs';
import type { GameRecord } from './state';
import { detectCustomLayout } from './validate';

export interface GameConfigCommands {
    /** A starting draft for a game folder (its Unreal layout found automatically). */
    fromFolder(path: string): Promise<GameConfigFolder>;
    get(key: string): Promise<GameConfigEditable>;
    /** Saves a draft (a new config when `key` is null) and returns its key; `addPath` then manages that folder as the game. */
    save(key: string | null, draft: GameConfigDraft, addPath?: string): Promise<string>;
    addImage(key: string, sourcePath: string, kind: 'card' | 'background'): Promise<GameArt>;
    removeImage(key: string, fileName: string): Promise<GameArt>;
    inspectArchive(path: string): Promise<GameConfigArchiveInfo>;
    /** What a dropped archive is (see classifyArchive). Only lists it. */
    archiveKind(path: string): Promise<DroppedArchiveKind>;
    /** Installs a config from an archive, replacing an installed one of the same key only with `replace`. */
    importArchive(path: string, replace: boolean): Promise<GameConfigArchiveInfo>;
    /** Writes a zip of a config the user made. */
    exportTo(key: string, destZip: string): Promise<void>;
    remove(key: string): Promise<void>;
    /** Keys of the configs the user made in the app. */
    createdKeys(): Set<string>;
}

export interface GameConfigDeps {
    records(): Promise<GameRecord[]>;
    /** Rescans the configs (catalog.changed / games.changed); problems in other configs do not fail the command. */
    reload(): Promise<void>;
    art(key: string): GameArt;
    add(path: string): Promise<unknown>;
}

const PICTURE_TYPES: Record<string, string> = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg' };
const MAX_PICTURE_BYTES = 3 * 1024 * 1024;

/** The card picture in an unpacked config folder as a data: URL, or null (none, or too big to send). */
function cardPicture(dir: string): string | null {
    for (const [ext, type] of Object.entries(PICTURE_TYPES)) {
        const file = join(dir, `card.${ext}`);
        try {
            if (statSync(file).size > MAX_PICTURE_BYTES) return null;
            return `data:${type};base64,${readFileSync(file).toString('base64')}`;
        } catch {
            // no card of this type
        }
    }
    return null;
}

/**
 * What a dropped archive is, from its file list:
 * - a game config: a game.json at the top or in one folder;
 * - UE4SS: a UE4SS.dll anywhere;
 * - DNA:UE: a DNA/DNA.dll;
 * - a DNA part (e.g. a per-game profile): a DNA folder without DNA.dll, version.dll or a DNA/Mods folder
 *   (an archive with DNA/Mods is a DNA mod);
 * - anything else: a mod.
 */
export function classifyArchive(entries: readonly ArchiveEntry[]): DroppedArchiveKind {
    if (configPrefix(entries) !== null) return { kind: 'config' };
    const files = entries.filter((e) => !e.isDirectory).map((e) => e.path.toLowerCase());
    const name = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
    if (files.some((path) => name(path) === 'ue4ss.dll')) return { kind: 'loader', loader: 'ue4ss', part: false };
    if (files.some((path) => /(^|\/)dna\/dna\.dll$/.test(path))) return { kind: 'loader', loader: 'dna', part: false };
    const inDna = files.filter((path) => /(^|\/)dna\//.test(path));
    if (inDna.length > 0 && !inDna.some((path) => /(^|\/)dna\/mods\//.test(path)) && !files.some((path) => name(path) === 'version.dll')) {
        return { kind: 'loader', loader: 'dna', part: true };
    }
    return { kind: 'mod' };
}

export function createGameConfigCommands(core: Pick<Core, 'archives' | 'paths'>, deps: GameConfigDeps): GameConfigCommands {
    const userRoot = core.paths.gameConfigsDir;
    const folderOf = (key: string): string => {
        if (!GAME_KEY_PATTERN.test(key)) throw new AppError('INVALID_ARGS', 'Invalid game key');
        const folder = join(userRoot, key);
        if (!existsSync(join(folder, CONFIG_FILE))) throw new AppError('NOT_FOUND', 'That game config was not found. It may have been deleted.');
        return folder;
    };
    const created = (): Set<string> => readCreatedKeys(core.paths.stateDir);
    const markCreated = (key: string, own: boolean): void => {
        const keys = created();
        if (own === keys.has(key)) return;
        if (own) keys.add(key);
        else keys.delete(key);
        writeCreatedKeys(core.paths.stateDir, keys);
    };
    const reader = { list: (path: string) => core.archives.list(path), extract: (path: string, dest: string) => core.archives.extract(path, dest) };

    const inspect = async (path: string): Promise<GameConfigArchiveInfo> => {
        const extracted = await extractConfigArchive(reader, path, core.paths.tempDir);
        try {
            // An archive is installed under its folder's name, whatever its game.json calls the game: what it replaces is named too.
            const installedName = installedConfigName(userRoot, extracted.key);
            return { path, key: extracted.key, name: extracted.name, exists: installedName !== null, installedName, downloads: configDownloads(extracted.json), picture: cardPicture(extracted.dir) };
        } finally {
            await rm(extracted.staging, { recursive: true, force: true }).catch(() => undefined);
        }
    };

    return {
        async fromFolder(path) {
            const root = await folderFromInput(path);
            if (!(await isDirectory(root))) throw new AppError('GAME_INVALID', `Folder not found: ${root}`);
            const layout = await detectCustomLayout(root);
            if (!layout) {
                throw new AppError('GAME_INVALID', 'This folder does not look like an Unreal Engine game. Pick the folder that contains the game exe and the <Project>/Content/Paks folder.');
            }
            return { path: root, draft: newDraft(root, layout) };
        },

        async get(key) {
            const folder = folderOf(key);
            const records = await deps.records();
            return { key, draft: draftFromFolder(folder), art: deps.art(key), ownConfig: created().has(key), usedBy: records.filter((r) => r.gameKey === key).map((r) => r.id) };
        },

        async save(key, draft, addPath) {
            if (!draft.name.trim()) throw new AppError('INVALID_ARGS', 'The game needs a name.');
            const isNew = key === null;
            const target = key ?? freeKey(userRoot, keyFromName(draft.name));
            if (!isNew) folderOf(target);
            saveDraft(userRoot, target, draft);
            if (isNew) markCreated(target, true);
            await deps.reload();
            if (addPath) await deps.add(addPath);
            return target;
        },

        async addImage(key, sourcePath, kind) {
            addImage(folderOf(key), sourcePath, kind);
            await deps.reload();
            return deps.art(key);
        },

        async removeImage(key, fileName) {
            removeImage(folderOf(key), fileName);
            await deps.reload();
            return deps.art(key);
        },

        inspectArchive: inspect,

        async archiveKind(path) {
            if (!isAbsolute(path) || !core.archives.isSupported(path)) throw new AppError('ARCHIVE_INVALID', 'Unsupported archive type (use .zip, .7z or .rar)');
            return classifyArchive(await core.archives.list(path));
        },

        async importArchive(path, replace) {
            const extracted = await extractConfigArchive(reader, path, core.paths.tempDir);
            const downloads = configDownloads(extracted.json);
            try {
                const installedName = installedConfigName(userRoot, extracted.key);
                if (installedName !== null && !replace) throw new AppError('INVALID_ARGS', `A config for ${installedName} is already installed.`);
                installExtractedConfig(extracted, userRoot);
                // Someone else's config: never exportable as the user's own, even when it replaces one they made.
                markCreated(extracted.key, false);
            } finally {
                await rm(extracted.staging, { recursive: true, force: true }).catch(() => undefined);
            }
            await deps.reload();
            return { path, key: extracted.key, name: extracted.name, exists: true, downloads };
        },

        async exportTo(key, destZip) {
            const folder = folderOf(key);
            if (!created().has(key)) throw new AppError('INVALID_ARGS', 'Only game configs you made in the app can be exported.');
            rmSync(destZip, { force: true });
            await createZip(destZip, folder, exportableFiles(folder));
        },

        async remove(key) {
            const folder = folderOf(key);
            const users = (await deps.records()).filter((r) => r.gameKey === key);
            if (users.length > 0) throw new AppError('INVALID_ARGS', 'A managed game still uses this config. Stop managing it first.');
            rmSync(folder, { recursive: true, force: true });
            markCreated(key, false);
            await deps.reload();
        },

        createdKeys: created,
    };
}
