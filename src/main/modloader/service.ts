/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/modloader/service.ts
* 
* Defines the modloader manager interface for installing, uninstalling and configuring loaders.
* 
*/
import { readFile } from 'node:fs/promises';
import { basename, isAbsolute, join } from 'node:path';
import { AppError } from '@shared/errors';
import type { JobRef, LoaderUpdateInfo, ModloaderKind, ModloaderSource, ModloaderSpec, ModloaderStatus, NexusState, Ue4ssSettings } from '@shared/types';
import { compareVersions } from '../mods/updates';
import type { Core, ModloaderService, ResolvedGame } from '../core';
import { writeTextFileAtomic } from '../base/json-file';
import { isFile } from '../base/fs';
import { LOADER_DRIVERS } from './drivers';
import { parseIni, updateIni } from './ini';
import type { IniValue } from './ini';
import type { InstallCore } from './install';
import { installLoader } from './install';
import { LOADER_LABELS, latestRelease, nxmMatches, nxmPiece, versionFromFileName } from './source';
import { readRecord } from './record';
import type { NxmGrant } from './source';
import { modloaderStatuses, NO_NEXUS } from './status';
import { uninstallLoader } from './uninstall';

export interface ModloaderManager extends ModloaderService {
    /** Starts the install job; the returned promise settles when the job has been started. */
    /** `part`: install just that part of the loader (e.g. a missing profile). */
    install(gameId: string, kind: ModloaderKind, nxmToken?: string, part?: string, local?: { path: string; version: string }): Promise<{ ref: JobRef; done: Promise<void> }>;
    /** Installs a loader release (or, with `part`, one of its parts) from an archive the user dropped on the app. */
    installFile(gameId: string, kind: ModloaderKind, archivePath: string, part?: string): Promise<{ ref: JobRef; done: Promise<void> }>;
    uninstall(gameId: string, kind: ModloaderKind): Promise<void>;
    /** Each loader and part the app installed for the game, against what a reinstall would install now (nothing is downloaded). */
    checkUpdates(gameId: string): Promise<LoaderUpdateInfo[]>;
    /** UE4SS only. */
    getSettings(gameId: string): Promise<Ue4ssSettings>;
    /** UE4SS only. */
    setSettings(gameId: string, values: Record<string, IniValue>): Promise<Ue4ssSettings>;
}

const iniPath = (game: ResolvedGame): string => join(game.paths.ue4ssRoot, 'UE4SS-settings.ini');

/** What the mod loader service reads from the other services. */
export type ModloaderCore = InstallCore & Pick<Core, 'gameLocks' | 'games' | 'jobs' | 'logger'>;

export function createModloaderManager(core: ModloaderCore): ModloaderManager {
    const log = core.logger.child('modloader');
    /** Games with a loader install or removal started: a second one is refused rather than queued. */
    const busy = new Set<string>();

    const nexusState = (): NexusState => {
        try {
            return core.nexus.state();
        } catch {
            return NO_NEXUS;
        }
    };

    const specOf = (game: ResolvedGame, kind: ModloaderKind): ModloaderSpec => {
        // A switched-off loader is only reachable once it was found installed (reinstall takes it over).
        const spec = game.modloaderSpecs.find((s) => s.kind === kind) ?? game.hiddenModloaderSpecs?.find((s) => s.kind === kind);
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

    /**
     * Checks an nxm token against the Nexus sources of the spec and of its parts. The link is not used
     * up here: the Nexus service keeps it until the install it is for has succeeded.
     * `part` is set when the link is for one of the parts' pages (only that part is then installed).
     */
    const grantFor = (spec: ModloaderSpec, token: string): { grant: NxmGrant; piece: string; part?: string } => {
        const grant = core.nexus.nxmGrant(token);
        if (!grant) throw new AppError('NOT_FOUND', 'This download link has expired. Use "Mod manager download" on Nexus Mods again.');
        // The one download the link's file is for: a loader and its part may share a page, each with its own file.
        const piece = nxmPiece(spec, grant);
        if (piece === null) {
            const samePage = [...spec.sources, ...(spec.parts ?? []).flatMap((p) => p.sources)].some((source) => nxmMatches(source, grant));
            throw new AppError(
                'INVALID_ARGS',
                samePage
                    ? `This download link is for another file of the ${LOADER_LABELS[spec.kind]} Nexus Mods page than the one this game's config names.`
                    : `This download link is not for a ${LOADER_LABELS[spec.kind]} Nexus Mods page.`,
            );
        }
        return piece === 'core' ? { grant, piece } : { grant, piece, part: piece };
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

        async install(gameId, kind, nxmToken, part, local) {
            const game = await core.games.resolve(gameId);
            const spec = specOf(game, kind);
            const driver = LOADER_DRIVERS[kind];
            if (part && !spec.parts?.some((p) => p.id === part)) throw new AppError('NOT_FOUND', `${driver.label} has no part "${part}" for ${game.name}.`);
            claim(gameId);
            try {
                const taken = nxmToken ? grantFor(spec, nxmToken) : null;
                const only = taken?.part ?? part;
                const current = await statusOf(game, kind);
                const partName = only ? spec.parts?.find((p) => p.id === only)?.name : undefined;
                const title = `${partName ? `Install ${partName}` : `Install ${driver.label}`}${local ? ` from ${basename(local.path)}` : ''} for ${game.name}`;
                // The game lock is shared with the mods service: loader and mod installs never write the
                // same game folder at the same time.
                const job = core.jobs.start({ kind: 'modloader', subject: { kind: 'modloader', gameId, loader: kind, part: only ?? null }, title, gameId, cancellable: true }, (ctx) =>
                    core.gameLocks.run(gameId, () =>
                        installLoader(core, game, spec, driver, ctx, {
                            nxm: taken?.grant ?? null,
                            ...(taken ? { nxmFor: taken.piece } : {}),
                            external: current?.external ?? false,
                            ...(only ? { only } : {}),
                            ...(local ? { local: { ...local, ...(only ? { part: only } : {}) } } : {}),
                        }),
                    ),
                );
                // The job answers for the link from here: installed uses it up, a failure puts it back in
                // front of the user (the download is part of the install, so any failure counts).
                if (nxmToken) core.nexus.nxmStarted(nxmToken);
                const settle = (): void => {
                    busy.delete(gameId);
                    refreshGames();
                };
                job.done.then(
                    () => {
                        if (nxmToken) core.nexus.nxmUsed(nxmToken);
                        settle();
                    },
                    (error: unknown) => {
                        if (nxmToken) core.nexus.nxmFailed(nxmToken, error);
                        settle();
                    },
                );
                return job;
            } catch (error) {
                busy.delete(gameId);
                throw error;
            }
        },

        async installWithin(gameId, kind, job) {
            const game = await core.games.resolve(gameId);
            const spec = specOf(game, kind);
            const driver = LOADER_DRIVERS[kind];
            claim(gameId);
            try {
                const current = await statusOf(game, kind);
                job.log(`Installing ${driver.label}`);
                await core.gameLocks.run(gameId, () => installLoader(core, game, spec, driver, job, { nxm: null, external: current?.external ?? false }));
            } finally {
                busy.delete(gameId);
                refreshGames();
            }
        },

        async installFile(gameId, kind, archivePath, part) {
            if (!isAbsolute(archivePath) || !core.archives.isSupported(archivePath)) throw new AppError('ARCHIVE_INVALID', 'Unsupported archive type (use .zip, .7z or .rar)');
            if (!(await isFile(archivePath))) throw new AppError('NOT_FOUND', 'That file was not found.');
            return this.install(gameId, kind, undefined, part, { path: archivePath, version: versionFromFileName(basename(archivePath)) });
        },

        async checkUpdates(gameId) {
            const game = await core.games.resolve(gameId);
            const record = await readRecord(game.paths.root);
            const deps = { downloads: core.downloads, nexus: core.nexus };
            const check = async (kind: ModloaderKind, part: { id: string; name: string } | null, sources: readonly ModloaderSource[], installed: string | null): Promise<LoaderUpdateInfo> => {
                const base = { kind, part: part?.id ?? null, name: part?.name ?? LOADER_LABELS[kind], installedVersion: installed };
                try {
                    const latest = await latestRelease(kind, sources, deps);
                    const differs = latest.version !== null && latest.version !== installed;
                    // A moving source only counts as an update when it is newer; a pinned one whenever the config names another release.
                    const update = differs && (latest.pinned || installed === null || compareVersions(latest.version ?? '', installed) > 0);
                    const state = update ? 'update' : latest.pinned ? 'pinned' : 'current';
                    return { ...base, latestVersion: latest.version, state, needsNexusLink: latest.needsNexusLink, nexusUrl: latest.nexusUrl, error: null };
                } catch (error) {
                    return { ...base, latestVersion: null, state: 'unknown', needsNexusLink: false, nexusUrl: null, error: AppError.from(error).message };
                }
            };
            const checks: Promise<LoaderUpdateInfo>[] = [];
            for (const spec of game.modloaderSpecs) {
                // Only what the app installed: a loader installed by hand is the user's to update.
                const entry = record?.loaders[spec.kind];
                if (entry) checks.push(check(spec.kind, null, spec.sources, entry.installedVersion));
                for (const part of spec.parts ?? []) {
                    const installed = record?.parts?.[spec.kind]?.[part.id];
                    if (installed) checks.push(check(spec.kind, part, part.sources, installed.installedVersion));
                }
            }
            return Promise.all(checks);
        },

        async uninstall(gameId, kind) {
            const game = await core.games.resolve(gameId);
            specOf(game, kind);
            const driver = LOADER_DRIVERS[kind];
            claim(gameId);
            try {
                const result = await core.gameLocks.run(gameId, () =>
                    uninstallLoader(game.paths.root, kind, {
                        isProtected: (rel) => driver.isProtected(game, rel),
                        log: (text) => log.info(`${gameId}: ${text}`),
                        leftovers: driver.leftovers?.(game),
                    }),
                );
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
            // No spec check: a UE4SS installed by hand (not in the game's config) has settings too.
            return parseIni(await readIni(game));
        },

        async setSettings(gameId, values) {
            const game = await core.games.resolve(gameId);
            return core.gameLocks.run(gameId, async () => {
                const next = updateIni(await readIni(game), values);
                await writeTextFileAtomic(iniPath(game), next);
                return parseIni(next);
            });
        },
    };
}
