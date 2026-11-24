import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AppError } from '@shared/errors';
import type { JobRef, ModloaderKind, ModloaderSpec, ModloaderStatus, NexusState, Ue4ssSettings } from '@shared/types';
import type { Core, ModloaderService, ResolvedGame } from '../core';
import { writeTextFileAtomic } from '../games/json-file';
import { installAppMods } from './app-mods';
import { LOADER_DRIVERS } from './drivers';
import { parseIni, updateIni } from './ini';
import type { IniValue } from './ini';
import { installLoader } from './install';
import { LOADER_LABELS, nxmMatches } from './source';
import type { NxmGrant } from './source';
import { modloaderStatuses, NO_NEXUS } from './status';
import { uninstallLoader } from './uninstall';

export interface ModloaderManager extends ModloaderService {
    /** Starts the install job; the returned promise settles when the job has been started. */
    install(gameId: string, kind: ModloaderKind, nxmToken?: string): Promise<{ ref: JobRef; done: Promise<void> }>;
    uninstall(gameId: string, kind: ModloaderKind): Promise<void>;
    /** UE4SS only. */
    getSettings(gameId: string): Promise<Ue4ssSettings>;
    /** UE4SS only. */
    setSettings(gameId: string, values: Record<string, IniValue>): Promise<Ue4ssSettings>;
    /** Copies the app's bundled helper mods (Palworld server joining) and records them. */
    installAppMods(game: ResolvedGame): Promise<number>;
}

const iniPath = (game: ResolvedGame): string => join(game.paths.ue4ssRoot, 'UE4SS-settings.ini');

export function createModloaderManager(core: Core): ModloaderManager {
    const log = core.logger.child('modloader');
    const busy = new Set<string>();

    const nexusState = (): NexusState => {
        try {
            return core.nexus.state();
        } catch {
            return NO_NEXUS;
        }
    };

    const specOf = (game: ResolvedGame, kind: ModloaderKind): ModloaderSpec => {
        const spec = game.modloaderSpecs.find((s) => s.kind === kind);
        if (!spec) throw new AppError('UNSUPPORTED', `${LOADER_LABELS[kind]} is not supported for ${game.name}.`);
        return spec;
    };

    const statusOf = async (game: ResolvedGame, kind: ModloaderKind): Promise<ModloaderStatus | undefined> =>
        (await modloaderStatuses(game, nexusState())).find((s) => s.kind === kind);

    const claim = (gameId: string): void => {
        if (busy.has(gameId)) throw new AppError('BUSY', 'A mod loader is already being installed or removed for this game.');
        busy.add(gameId);
    };

    const refreshGames = (): void => {
        core.games.refresh().catch((error: unknown) => log.warn('games refresh failed', error));
    };

    /** Checks an nxm token against the spec's Nexus sources, then consumes it. */
    const takeGrant = (spec: ModloaderSpec, token: string): NxmGrant => {
        const pending = core.nexus.pendingNxm().find((request) => request.token === token);
        if (!pending) throw new AppError('NOT_FOUND', 'This download link has expired. Use "Mod manager download" on Nexus Mods again.');
        if (!spec.sources.some((source) => nxmMatches(source, pending))) {
            throw new AppError('INVALID_ARGS', `This download link is not for ${LOADER_LABELS[spec.kind]}'s Nexus Mods page.`);
        }
        const grant = core.nexus.takeNxmToken(token);
        if (!grant) throw new AppError('NOT_FOUND', 'This download link has expired. Use "Mod manager download" on Nexus Mods again.');
        return grant;
    };

    const readIni = async (game: ResolvedGame): Promise<string> => {
        try {
            return await readFile(iniPath(game), 'utf8');
        } catch {
            throw new AppError('NOT_FOUND', `UE4SS-settings.ini was not found for ${game.name}. Install UE4SS first.`);
        }
    };

    return {
        status: (game) => modloaderStatuses(game, nexusState()),

        async install(gameId, kind, nxmToken) {
            const game = await core.games.resolve(gameId);
            const spec = specOf(game, kind);
            const driver = LOADER_DRIVERS[kind];
            claim(gameId);
            try {
                const grant = nxmToken ? takeGrant(spec, nxmToken) : null;
                const current = await statusOf(game, kind);
                const job = core.jobs.start({ kind: 'modloader', modloaderKind: kind, title: `Install ${driver.label} for ${game.name}`, gameId, cancellable: true }, (ctx) =>
                    installLoader(core, game, spec, driver, ctx, { nxm: grant, external: current?.external ?? false }),
                );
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

        async uninstall(gameId, kind) {
            const game = await core.games.resolve(gameId);
            specOf(game, kind);
            const driver = LOADER_DRIVERS[kind];
            claim(gameId);
            try {
                const result = await uninstallLoader(game.paths.root, kind, {
                    isProtected: (rel) => driver.isProtected(game, rel),
                    log: (text) => log.info(`${gameId}: ${text}`),
                });
                if (!result.recorded) {
                    if ((await statusOf(game, kind))?.external) {
                        throw new AppError(
                            'UNSUPPORTED',
                            `${driver.label} was installed outside the app, so the app does not know which files to remove. Remove it manually.`,
                        );
                    }
                    throw new AppError('NOT_FOUND', `${driver.label} is not installed for this game.`);
                }
            } finally {
                busy.delete(gameId);
                refreshGames();
            }
        },

        async getSettings(gameId) {
            const game = await core.games.resolve(gameId);
            specOf(game, 'ue4ss');
            return parseIni(await readIni(game));
        },

        async setSettings(gameId, values) {
            const game = await core.games.resolve(gameId);
            specOf(game, 'ue4ss');
            const next = updateIni(await readIni(game), values);
            await writeTextFileAtomic(iniPath(game), next);
            return parseIni(next);
        },

        installAppMods: (game) => installAppMods(core, game),
    };
}
