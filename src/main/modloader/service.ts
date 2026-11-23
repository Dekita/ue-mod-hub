import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AppError } from '@shared/errors';
import type { JobRef, ModloaderSpec, Ue4ssSettings } from '@shared/types';
import type { Core, ModloaderService, ResolvedGame } from '../core';
import { writeTextFileAtomic } from '../games/json-file';
import { installAppMods } from './app-mods';
import { parseIni, updateIni } from './ini';
import type { IniValue } from './ini';
import { installModloader } from './install';
import { modloaderStatus } from './status';
import { uninstallRecorded } from './uninstall';

export interface ModloaderManager extends ModloaderService {
    /** Starts the install job; the returned promise settles when the job has been started. */
    install(gameId: string): Promise<{ ref: JobRef; done: Promise<void> }>;
    uninstall(gameId: string): Promise<void>;
    getSettings(gameId: string): Promise<Ue4ssSettings>;
    setSettings(gameId: string, values: Record<string, IniValue>): Promise<Ue4ssSettings>;
    /** Copies the app's bundled helper mods (Palworld server joining) and records them. */
    installAppMods(game: ResolvedGame): Promise<number>;
}

const iniPath = (game: ResolvedGame): string => join(game.paths.ue4ssRoot, 'UE4SS-settings.ini');

export function createModloaderManager(core: Core): ModloaderManager {
    const log = core.logger.child('modloader');
    const busy = new Set<string>();

    const specOf = (game: ResolvedGame): ModloaderSpec => {
        if (!game.modloaderSpec) throw new AppError('UNSUPPORTED', `UE4SS is not supported for ${game.name}.`);
        return game.modloaderSpec;
    };

    const claim = (gameId: string): void => {
        if (busy.has(gameId)) throw new AppError('BUSY', 'UE4SS is already being installed or removed for this game.');
        busy.add(gameId);
    };

    const refreshGames = (): void => {
        core.games.refresh().catch((error: unknown) => log.warn('games refresh failed', error));
    };

    const readIni = async (game: ResolvedGame): Promise<string> => {
        try {
            return await readFile(iniPath(game), 'utf8');
        } catch {
            throw new AppError('NOT_FOUND', `UE4SS-settings.ini was not found for ${game.name}. Install UE4SS first.`);
        }
    };

    return {
        status: modloaderStatus,

        async install(gameId) {
            const game = await core.games.resolve(gameId);
            const spec = specOf(game);
            claim(gameId);
            try {
                const current = await modloaderStatus(game);
                const job = core.jobs.start({ kind: 'modloader', title: `Install UE4SS for ${game.name}`, gameId, cancellable: true }, async (ctx) => {
                    if (current.state === 'installed') {
                        if (current.external) {
                            ctx.log('UE4SS files not installed by the app were found; they will be overwritten', 'warn');
                        } else {
                            ctx.log('Removing the previous UE4SS install');
                            await uninstallRecorded(game.paths.root, (text) => ctx.log(text));
                        }
                    }
                    await installModloader(core, game, spec, ctx);
                });
                const settle = (): void => {
                    busy.delete(gameId);
                    refreshGames();
                };
                job.done.then(settle, settle);
                return job;
            } catch (error) {
                busy.delete(gameId);
                throw error;
            }
        },

        async uninstall(gameId) {
            const game = await core.games.resolve(gameId);
            specOf(game);
            claim(gameId);
            try {
                const result = await uninstallRecorded(game.paths.root, (text) => log.info(`${gameId}: ${text}`));
                if (!result.recorded) {
                    const status = await modloaderStatus(game);
                    if (status.external) {
                        throw new AppError('UNSUPPORTED', 'UE4SS was installed outside the app, so the app does not know which files to remove. Remove it manually.');
                    }
                    throw new AppError('NOT_FOUND', 'UE4SS is not installed for this game.');
                }
            } finally {
                busy.delete(gameId);
                refreshGames();
            }
        },

        async getSettings(gameId) {
            const game = await core.games.resolve(gameId);
            return parseIni(await readIni(game));
        },

        async setSettings(gameId, values) {
            const game = await core.games.resolve(gameId);
            const next = updateIni(await readIni(game), values);
            await writeTextFileAtomic(iniPath(game), next);
            return parseIni(next);
        },

        installAppMods: (game) => installAppMods(core, game),
    };
}
