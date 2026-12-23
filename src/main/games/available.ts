/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/available.ts
*
* The game configs anyone can get (catalog/config-index.ts): lists them, marked installed or not,
* and gets one. Nexus Mods comes first, since its pages are what brings people to the app and what
* the author is rewarded for: a Premium account downloads the config from there, and without
* Premium its page is opened, to be downloaded with "Mod manager download" (the nxm link then goes
* the usual way). GitHub is used only for a config that is not on Nexus Mods, and its download must
* match the SHA-256 in the index.
*
* A download is held under its key until the user answers (`install` or `discard`), like a
* "Mod manager download" of a config, and it is checked to be the config it was got for.
*
*/
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { AppError } from '@shared/errors';
import type { AvailableConfigResult, AvailableGameConfig, GameConfigArchiveInfo, NexusFile } from '@shared/types';
import type { Core } from '../core';
import { modPageUrl } from '../nexus/map';
import type { ConfigIndex, ConfigIndexEntry } from './catalog/config-index';
import { MAX_ARCHIVE_BYTES } from './catalog/user-configs';
import type { GameConfigCommands } from './configs';

export interface AvailableConfigCommands {
    list(options?: { refresh?: boolean }): Promise<AvailableGameConfig[]>;
    /** Opens the config's Nexus Mods page, or downloads it and reports what it is (installs nothing). */
    get(key: string): Promise<AvailableConfigResult>;
    /** Installs the config `get` downloaded. `replace` must be true to replace that game's installed config. */
    install(key: string, replace: boolean): Promise<GameConfigArchiveInfo>;
    /** Drops the download `get` made (the user said no). */
    discard(key: string): Promise<void>;
}

export interface AvailableConfigDeps {
    index: ConfigIndex;
    configs: Pick<GameConfigCommands, 'inspectArchive' | 'importArchive'>;
    /** Keys of the configs in the user's games folder. */
    installedKeys(): Set<string>;
    openExternal(url: string): Promise<void>;
}

/** The config's download on its Nexus Mods page: the primary main file, else the newest main file, else the newest file still listed. */
export function pickConfigFile(files: readonly NexusFile[]): NexusFile | null {
    const newest = (list: NexusFile[]): NexusFile | null => [...list].sort((a, b) => (b.uploadedAt ?? '').localeCompare(a.uploadedAt ?? '') || b.fileId - a.fileId)[0] ?? null;
    const main = files.filter((f) => f.category === 'main');
    return main.find((f) => f.isPrimary) ?? newest(main) ?? newest(files.filter((f) => f.category !== 'archived' && f.category !== 'old'));
}

const nexusFilesUrl = (nexus: NonNullable<ConfigIndexEntry['nexus']>): string => `${modPageUrl(nexus.game, nexus.modId)}?tab=files`;

async function sha256Of(path: string): Promise<string> {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
    return hash.digest('hex');
}

export function createAvailableConfigs(core: Pick<Core, 'paths' | 'logger' | 'downloads' | 'nexus'>, deps: AvailableConfigDeps): AvailableConfigCommands {
    const log = core.logger.child('available-configs');
    const held = new Map<string, string>();

    const tempFile = async (ext: string): Promise<string> => {
        await mkdir(core.paths.tempDir, { recursive: true });
        return join(core.paths.tempDir, `game-config-${randomBytes(6).toString('hex')}${ext}`);
    };

    const fromNexus = async (nexus: NonNullable<ConfigIndexEntry['nexus']>): Promise<string> => {
        const file = pickConfigFile(await core.nexus.getFiles(nexus.game, nexus.modId));
        if (!file) throw new AppError('MOD_NOT_FOUND', 'This game config has no file to download on Nexus Mods');
        const url = await core.nexus.getDownloadUrl(nexus.game, nexus.modId, file.fileId);
        const path = await tempFile(/\.(zip|7z|rar)$/i.exec(file.fileName)?.[0]?.toLowerCase() ?? '.zip');
        await core.downloads.toFile(url, path, { maxBytes: MAX_ARCHIVE_BYTES });
        return path;
    };

    const fromGithub = async (github: NonNullable<ConfigIndexEntry['github']>): Promise<string> => {
        const path = await tempFile('.zip');
        await core.downloads.toFile(github.url, path, { maxBytes: MAX_ARCHIVE_BYTES });
        if ((await sha256Of(path)) !== github.sha256) {
            await rm(path, { force: true }).catch(() => undefined);
            throw new AppError('ARCHIVE_INVALID', 'The downloaded game config is not the one the list of configs names. Nothing was installed.');
        }
        return path;
    };

    const discard = async (key: string): Promise<void> => {
        const path = held.get(key);
        held.delete(key);
        if (path) await rm(path, { force: true }).catch(() => undefined);
    };

    const download = async (entry: ConfigIndexEntry): Promise<string> => {
        if (!entry.nexus) return fromGithub(entry.github!);
        try {
            return await fromNexus(entry.nexus);
        } catch (error) {
            const code = AppError.from(error).code;
            // Only a config that is gone from Nexus Mods is got from GitHub instead.
            if (!entry.github || (code !== 'MOD_NOT_FOUND' && code !== 'NOT_FOUND')) throw error;
            log.info(`${entry.key} is not on Nexus Mods (${code}), downloading it from GitHub`);
            return fromGithub(entry.github);
        }
    };

    return {
        async list(options) {
            const installed = deps.installedKeys();
            return (await deps.index.entries(options)).map((entry) => ({
                key: entry.key,
                name: entry.name,
                installed: installed.has(entry.key),
                nexusUrl: entry.nexus ? modPageUrl(entry.nexus.game, entry.nexus.modId) : null,
                github: entry.github !== null,
                picture: entry.picture,
            }));
        },

        async get(key) {
            const entry = await deps.index.entry(key);
            if (!entry) throw new AppError('NOT_FOUND', 'That game config is not in the list of available configs.');
            await discard(key);
            if (entry.nexus) {
                const state = core.nexus.state();
                if (!state.hasKey || state.account?.isPremium !== true) {
                    const url = nexusFilesUrl(entry.nexus);
                    await deps.openExternal(url);
                    return { kind: 'opened', url };
                }
            }
            const path = await download(entry);
            held.set(key, path);
            try {
                const info = await deps.configs.inspectArchive(path);
                if (info.key !== key) throw new AppError('ARCHIVE_INVALID', `This download is not the ${entry.name} game config. Nothing was installed.`);
                return { kind: 'archive', info };
            } catch (error) {
                await discard(key);
                throw error;
            }
        },

        async install(key, replace) {
            const path = held.get(key);
            if (!path) throw new AppError('NOT_FOUND', 'That download is gone. Get the game config again.');
            try {
                return await deps.configs.importArchive(path, replace);
            } finally {
                await discard(key);
            }
        },

        discard,
    };
}
