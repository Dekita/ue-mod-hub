/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/service.ts
* 
* Implements the games manager that adds, lists, launches and tracks the user's games.
* 
*/
import { existsSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { AppError } from '@shared/errors';
import type { DetectedGame, GameDefinition, ManagedGame, ModloaderStatus, NexusState, PlatformTarget } from '@shared/types';
import type { Core, GameSummary, GamesService, ResolvedGame } from '../core';
import { readLegacyStore } from '../settings/legacy-store';
import { baseStatus, NO_NEXUS } from '../modloader/status';
import { managedGameId } from '../base/ids';
import { readSteamBuildId } from './detect';
import type { FoundInstall } from './detect';
import type { ArtFile } from './catalog/loader';
import { summarizeProblems } from './catalog/loader';
import type { CatalogStore } from './catalog/store';
import { gameImageNames, launchPlan } from './launch';
import { loadGameRecords, saveGameRecords } from './state';
import type { GameRecord } from './state';
import { matchCatalog, targetFor, validateTarget } from './validate';
import { createGameConfigCommands } from './configs';
import type { GameConfigCommands } from './configs';
import type { AvailableConfigCommands } from './available';
import { forgetCreatedKeys, readCreatedKeys, saveDraft, writeCreatedKeys } from './catalog/user-configs';
import { buildGamePaths } from './game-paths';
import { folderFromInput, isDirectory } from '../base/fs';
import { VanillaSessions } from './vanilla';

export interface GamesDeps {
    /** Opens a store launch link (`steam://rungameid/<id>`, from launchPlan). */
    openExternal(url: string): Promise<void>;
    spawnExe(exe: string, cwd: string): Promise<void>;
    runningImages(): Promise<Set<string> | null>;
    detect(catalog: readonly GameDefinition[]): Promise<FoundInstall[]>;
    /** Where game definitions come from (the per-game folders). */
    catalog: CatalogStore;
    vanillaPollMs?: number;
}

/** GamesService plus the commands only the games handlers use. */
export interface GamesManager extends GamesService {
    catalog(): GameDefinition[];
    /**
     * Rescans the game-config folders, emits catalog.changed + games.changed. Throws INVALID_ARGS (after
     * loading the valid ones) when a config was skipped. Problems that leave a game loaded (a missing
     * picture, too many backgrounds) do not throw: they are shown as the notices of a finished job.
     */
    reloadCatalog(): Promise<GameDefinition[]>;
    /** Problems found by the last catalog load. */
    catalogProblems(): string[];
    /** Image the app://game-art route may serve. */
    artFile(gameKey: string, fileName: string): ArtFile | null;
    detect(): Promise<DetectedGame[]>;
    add(args: { path: string }): Promise<ManagedGame>;
    /** Making, editing, importing and exporting game configs. */
    configs: GameConfigCommands;
    /** The game configs anyone can get (set by createGamesService). */
    available: AvailableConfigCommands;
    remove(gameId: string): Promise<void>;
    setActive(gameId: string): Promise<void>;
    dispose(): void;
}

/**
 * Games added as "custom" by earlier versions kept their layout in games.json; each becomes a config
 * folder of the user's own (so it can be edited and exported) and the record a plain one.
 */
function convertCustomRecords(records: GameRecord[], userRoot: string, stateDir: string): { records: GameRecord[]; converted: number } {
    let converted = 0;
    const created = readCreatedKeys(stateDir);
    const next = records.map((record) => {
        const custom = (record as GameRecord & { custom?: { name: string; nexusSlug: string | null; projectRoot: string; exe: string } }).custom;
        if (!custom) return record;
        try {
            if (!existsSync(join(userRoot, record.gameKey))) {
                saveDraft(userRoot, record.gameKey, {
                    name: custom.name,
                    description: '',
                    nexusSlug: custom.nexusSlug ?? '',
                    variant: record.variant,
                    platform: record.platform,
                    projectRoot: custom.projectRoot,
                    exe: custom.exe,
                    steamAppId: '',
                    launchViaSteam: false,
                    loaders: { ue4ss: true, dna: false },
                    colours: null,
                });
                created.add(record.gameKey);
            }
        } catch {
            return record;
        }
        converted++;
        const { custom: _custom, ...plain } = record as GameRecord & { custom?: unknown };
        return plain as GameRecord;
    });
    if (converted > 0) writeCreatedKeys(stateDir, created);
    return { records: next, converted };
}

const samePath = (a: string, b: string): boolean => resolvePath(a).toLowerCase() === resolvePath(b).toLowerCase();

/** What the games service reads from the other services. */
export type GamesCore = Pick<Core, 'archives' | 'downloads' | 'events' | 'jobs' | 'logger' | 'modloader' | 'mods' | 'nexus' | 'paths' | 'settings'>;

export function createGamesManager(core: GamesCore, deps: GamesDeps): GamesManager {
    const log = core.logger.child('games');
    const store = deps.catalog;
    const catalog = (): GameDefinition[] => store.current().games;
    let records: GameRecord[] | null = null;
    let loading: Promise<GameRecord[]> | null = null;
    let writeQueue: Promise<unknown> = Promise.resolve();
    let resumed = false;
    let problemShown = false;

    const vanilla = new VanillaSessions({
        stateDir: core.paths.stateDir,
        logger: log,
        mods: { disableAll: (id) => core.mods.disableAll(id), enable: (id, keys) => core.mods.enable(id, keys), list: async (id) => core.mods.list(id) },
        runningImages: () => deps.runningImages(),
        onRestored: () => void emitChanged(),
        // Shown to the user the way a job's notices are (which also logs it).
        notify: (text) => {
            const { done } = core.jobs.start({ kind: 'repair', title: 'Vanilla play', cancellable: false }, async (job) => job.notice(text));
            done.catch(() => undefined);
        },
        pollMs: deps.vanillaPollMs,
    });

    const load = async (force = false): Promise<GameRecord[]> => {
        if (records && !force) return records;
        loading ??= (async () => {
            const knownKeys = new Set(catalog().map((game) => game.key));
            const loaded = await loadGameRecords(core.paths.stateDir, knownKeys, () => readLegacyStore(core.paths.userData, '[dek.ue.appdata]'));
            records = loaded.games;
            if (loaded.problem && !problemShown) {
                // Shown to the user the way a job's notices are (which also logs it), once per run.
                problemShown = true;
                const problem = loaded.problem;
                const { done } = core.jobs.start({ kind: 'repair', title: 'Game list', cancellable: false }, async (job) => job.notice(problem));
                done.catch(() => undefined);
            }
            const custom = convertCustomRecords(records, core.paths.gameConfigsDir, core.paths.stateDir);
            if (custom.converted > 0) {
                records = custom.records;
                await saveGameRecords(core.paths.stateDir, records);
                store.reload();
                log.info(`made game configs for ${custom.converted} custom game(s)`);
            }
            if (loaded.fresh) {
                await saveGameRecords(core.paths.stateDir, records);
                if (records.length > 0) log.info(`migrated ${records.length} game(s) from the previous app`);
                if (loaded.migratedActiveId && core.settings.get().activeGameId === null) core.settings.setActiveGame(loaded.migratedActiveId);
            }
            return records;
        })().finally(() => {
            loading = null;
        });
        const result = await loading;
        if (!resumed) {
            resumed = true;
            void vanilla.resumePending().catch((error: unknown) => log.error('could not resume vanilla sessions', error));
        }
        return result;
    };

    /** Runs `task` after every queued mutation (and before any later one). */
    const serial = <T>(task: () => Promise<T>): Promise<T> => {
        const run = writeQueue.then(task);
        writeQueue = run.catch(() => undefined);
        return run;
    };

    /** Serialises read-modify-write of the records. */
    const mutate = <T>(change: (current: GameRecord[]) => Promise<{ next: GameRecord[]; result: T }>): Promise<T> =>
        serial(async () => {
            const { next, result } = await change(await load());
            await saveGameRecords(core.paths.stateDir, next);
            records = next;
            return result;
        });

    const definitionFor = (record: GameRecord): GameDefinition | null => {
        return catalog().find((game) => game.key === record.gameKey) ?? null;
    };

    const recordTarget = (record: GameRecord, definition: GameDefinition | null): PlatformTarget | null =>
        definition ? targetFor(definition, record.variant, record.platform) : null;

    const resolveRecord = async (record: GameRecord): Promise<ResolvedGame> => {
        const definition = definitionFor(record);
        const target = recordTarget(record, definition);
        if (!definition || !target) throw new AppError('GAME_INVALID', `${record.gameKey} is no longer a supported game.`);
        if (!(await validateTarget(record.path, record.platform, target))) {
            throw new AppError('GAME_INVALID', `${definition.name} was not found at ${record.path}. It may have been moved or uninstalled.`);
        }
        return {
            id: record.id,
            gameKey: record.gameKey,
            name: definition.name,
            nexusSlug: definition.nexusSlug,
            definition,
            target,
            platform: record.platform,
            variant: record.variant,
            modloaderSpecs: definition.variants[record.variant]?.modloaders ?? [],
            hiddenModloaderSpecs: definition.variants[record.variant]?.hiddenModloaders ?? [],
            paths: await buildGamePaths(record.path, record.platform, target),
            buildId: record.platform === 'steam' && target.appId ? await readSteamBuildId(record.path, target.appId) : null,
        };
    };

    /** Loader statuses of a game whose folder cannot be looked at: every supported loader as not installed. */
    const fallbackStatuses = (definition: GameDefinition | null, record: GameRecord): ModloaderStatus[] => {
        let nexus: NexusState = NO_NEXUS;
        try {
            nexus = core.nexus.state();
        } catch {
            // nexus not available yet
        }
        return (definition?.variants[record.variant]?.modloaders ?? []).map((spec) => baseStatus(spec, nexus));
    };

    const toManaged = async (record: GameRecord): Promise<ManagedGame> => {
        const definition = definitionFor(record);
        let resolved: ResolvedGame | null = null;
        try {
            resolved = await resolveRecord(record);
        } catch {
            resolved = null;
        }
        let modloaders = fallbackStatuses(definition, record);
        if (resolved) {
            try {
                modloaders = await core.modloader.status(resolved);
            } catch (error) {
                log.warn(`modloader status failed for ${record.id}`, error);
            }
        }
        let counts = { installed: 0, enabled: 0 };
        try {
            counts = await core.mods.counts(record.id);
        } catch {
            // mods module unavailable or game broken: show zeros
        }
        return {
            id: record.id,
            gameKey: record.gameKey,
            platform: record.platform,
            variant: record.variant,
            name: definition?.name ?? record.gameKey,
            nexusSlug: definition?.nexusSlug ?? null,
            appNexusModId: definition?.appNexusModId ?? null,
            custom: readCreatedKeys(core.paths.stateDir).has(record.gameKey),
            path: record.path,
            valid: resolved !== null,
            modloaders,
            installedModCount: counts.installed,
            enabledModCount: counts.enabled,
            buildId: resolved?.buildId ?? null,
        };
    };

    const list = async (): Promise<ManagedGame[]> => Promise.all((await load()).map(toManaged));

    const summaryOf = (record: GameRecord): GameSummary => {
        const definition = definitionFor(record);
        return {
            id: record.id,
            gameKey: record.gameKey,
            platform: record.platform,
            variant: record.variant,
            name: definition?.name ?? record.gameKey,
            nexusSlug: definition?.nexusSlug ?? null,
            appNexusModId: definition?.appNexusModId ?? null,
            custom: readCreatedKeys(core.paths.stateDir).has(record.gameKey),
            path: record.path,
            loaders: (definition?.variants[record.variant]?.modloaders ?? []).map((spec) => spec.kind),
        };
    };
    const summaries = async (): Promise<GameSummary[]> => (await load()).map(summaryOf);

    const emitChanged = async (): Promise<void> => {
        try {
            core.events.emit('games.changed', await list());
        } catch (error) {
            log.warn('could not emit games.changed', error);
        }
    };

    const find = async (gameId: string): Promise<GameRecord> => {
        const record = (await load()).find((game) => game.id === gameId);
        if (!record) throw new AppError('GAME_NOT_FOUND', 'That game is not managed by the app.');
        return record;
    };

    const ensureActive = (preferId: string): void => {
        if (core.settings.get().activeGameId === null) core.settings.setActiveGame(preferId);
    };

    const launchResolved = async (game: ResolvedGame): Promise<void> => {
        const plan = launchPlan(game);
        log.info(`launching ${game.id} via ${plan.kind}`);
        if (plan.kind === 'store') await deps.openExternal(plan.url);
        else await deps.spawnExe(plan.exe, plan.cwd);
    };

    /** Rescans the configs and tells the windows; problems in configs are logged, not thrown. */
    const reloadQuietly = async (): Promise<void> => {
        forgetCreatedKeys(core.paths.stateDir);
        const loaded = store.reload();
        core.events.emit('catalog.changed', withOwnFlag(loaded.games));
        await emitChanged();
    };

    const withOwnFlag = (games: readonly GameDefinition[]): GameDefinition[] => {
        const own = readCreatedKeys(core.paths.stateDir);
        return games.map((game) => (own.has(game.key) ? { ...game, ownConfig: true } : game));
    };

    const manager: GamesManager = {
        list,

        async resolve(gameId) {
            return resolveRecord(await find(gameId));
        },

        summaries,

        async findByNexusSlug(slug) {
            const wanted = slug.toLowerCase();
            const matches = (await summaries()).filter((game) => game.nexusSlug?.toLowerCase() === wanted);
            const activeId = core.settings.get().activeGameId;
            return matches.find((g) => g.id === activeId) ?? matches[0] ?? null;
        },

        async launch(gameId, options) {
            await load();
            const game = await manager.resolve(gameId);
            if (options?.vanilla) {
                await vanilla.start(gameId, await gameImageNames(game), () => launchResolved(game), { viaStore: launchPlan(game).kind === 'store' });
                await emitChanged();
                return;
            }
            if (vanilla.isWatching(gameId)) throw new AppError('BUSY', `${game.name} is still running in vanilla mode.`);
            // A leftover vanilla session (app closed while playing) is restored before a normal launch.
            await vanilla.restore(gameId);
            await launchResolved(game);
        },

        async refresh() {
            // Through the write queue, so a reload never lands between a mutation's read and its save.
            await serial(() => load(true));
            await emitChanged();
            // The mods service refreshes the games after every change to a game's mods: a mod the user
            // switched on themselves is no longer vanilla play's to restore. Not awaited: it may be
            // queued behind the very mods call that caused this refresh.
            void vanilla.reconcile().catch((error: unknown) => log.warn('could not update the vanilla sessions', error));
        },

        catalog: () => withOwnFlag(catalog()),

        async reloadCatalog() {
            forgetCreatedKeys(core.paths.stateDir);
            const loaded = store.reload();
            core.events.emit('catalog.changed', withOwnFlag(loaded.games));
            // Managed games may resolve differently now (or not at all: they then show as invalid).
            await emitChanged();
            if (loaded.problems.some((p) => p.severity === 'error')) throw new AppError('INVALID_ARGS', summarizeProblems(loaded.problems));
            if (loaded.problems.length > 0) {
                // Every game loaded: said the way a job's notices are (which also logs them), not as a failure.
                const notices = loaded.problems.map((p) => p.message);
                const { done } = core.jobs.start({ kind: 'repair', title: 'Game configs', cancellable: false }, async (job) => notices.forEach((text) => job.notice(text)));
                done.catch(() => undefined);
            }
            return withOwnFlag(loaded.games);
        },

        catalogProblems: () => store.current().problems.map((p) => p.message),

        artFile: (gameKey, fileName) => store.artFile(gameKey, fileName),

        async detect() {
            const current = await load();
            const found = await deps.detect(catalog());
            const seen = new Set<string>();
            const detected: DetectedGame[] = [];
            for (const install of found) {
                const id = managedGameId(install.definition.key, install.platform, install.variant);
                const key = `${id}|${install.path.toLowerCase()}`;
                if (seen.has(key)) continue;
                seen.add(key);
                detected.push({
                    gameKey: install.definition.key,
                    name: install.definition.name,
                    platform: install.platform,
                    variant: install.variant,
                    path: install.path,
                    alreadyManaged: current.some((r) => r.id === id || samePath(r.path, install.path)),
                });
            }
            return detected;
        },

        async add({ path }) {
            const root = await folderFromInput(path);
            if (!(await isDirectory(root))) throw new AppError('GAME_INVALID', `Folder not found: ${root}`);
            const added = await mutate(async (current) => {
                const match = await matchCatalog(root, catalog());
                let record: GameRecord;
                if (match) {
                    record = { id: managedGameId(match.definition.key, match.platform, match.variant), gameKey: match.definition.key, platform: match.platform, variant: match.variant, path: root };
                } else {
                    throw new AppError(
                        'GAME_INVALID',
                        'None of your game configs matches this folder. Pick the folder that contains the game exe, or add a config for the game first.',
                    );
                }
                // Same id again (e.g. the install moved): the new path replaces the old one.
                return { next: [...current.filter((g) => g.id !== record.id), record], result: record };
            });
            log.info(`added ${added.id} at ${added.path}`);
            ensureActive(added.id);
            const managed = await toManaged(added);
            await emitChanged();
            return managed;
        },

        async remove(gameId) {
            await find(gameId);
            await vanilla.restore(gameId).catch((error: unknown) => log.error(`could not restore vanilla session of ${gameId} before removal`, error));
            await mutate(async (current) => ({ next: current.filter((g) => g.id !== gameId), result: undefined }));
            if (core.settings.get().activeGameId === gameId) {
                const games = await list();
                core.settings.setActiveGame(games.find((g) => g.valid)?.id ?? null);
            }
            log.info(`removed ${gameId}`);
            await emitChanged();
        },

        async setActive(gameId) {
            await find(gameId);
            core.settings.setActiveGame(gameId);
        },

        configs: undefined as unknown as GameConfigCommands,
        available: undefined as unknown as AvailableConfigCommands,

        dispose() {
            vanilla.dispose();
        },
    };
    manager.configs = createGameConfigCommands(core, {
        records: () => load(),
        reload: reloadQuietly,
        art: (key) => catalog().find((g) => g.key === key)?.art ?? { card: null, backgrounds: [] },
        add: (path) => manager.add({ path }),
    });
    return manager;
}
