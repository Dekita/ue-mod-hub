import { resolve as resolvePath } from 'node:path';
import { AppError } from '@shared/errors';
import type { DetectedGame, GameDefinition, ManagedGame, ModloaderSpec, ModloaderStatus, NexusState, PlatformTarget } from '@shared/types';
import type { Core, GamesService, ResolvedGame } from '../core';
import { readLegacyStore } from '../base/legacy-store';
import { baseStatus, NO_NEXUS } from '../modloader/status';
import { managedGameId } from '../base/ids';
import type { FoundInstall } from './detect';
import type { ArtFile } from './catalog/loader';
import { summarizeProblems } from './catalog/loader';
import type { CatalogStore } from './catalog/store';
import { gameImageNames, launchPlan } from './launch';
import { loadGameRecords, saveGameRecords } from './state';
import type { CustomGameData, GameRecord } from './state';
import { buildGamePaths, detectCustomLayout, isDirectory, matchCatalog, targetFor, validateTarget } from './validate';
import { VanillaSessions } from './vanilla';

export interface GamesDeps {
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
    /** Rescans the game-config folders, emits catalog.changed + games.changed. Throws INVALID_ARGS (after loading the valid ones) when some configs are bad. */
    reloadCatalog(): Promise<GameDefinition[]>;
    /** Problems found by the last catalog load. */
    catalogProblems(): string[];
    /** Image the app://game-art route may serve. */
    artFile(gameKey: string, fileName: string): ArtFile | null;
    detect(): Promise<DetectedGame[]>;
    add(args: { path: string; custom?: { name: string; nexusSlug: string | null } }): Promise<ManagedGame>;
    remove(gameId: string): Promise<void>;
    setActive(gameId: string): Promise<void>;
    dispose(): void;
}

/** Custom Unreal games get the same optional stable UE4SS the catalog uses for most games. */
function customModloader(): ModloaderSpec {
    return {
        kind: 'ue4ss',
        required: false,
        sources: [{ type: 'github', repo: 'UE4SS-RE/RE-UE4SS', tag: 'v3.0.1', asset: '^UE4SS_v3\\.0\\.1\\.zip$' }],
        patches: {},
        settings: {},
    };
}

export function customDefinition(record: GameRecord, custom: CustomGameData): GameDefinition {
    return {
        key: record.gameKey,
        name: custom.name,
        nexusSlug: custom.nexusSlug,
        custom: true,
        description: null,
        source: 'user',
        art: { card: null, backgrounds: [] },
        defaultThemeId: null,
        themeVars: null,
        variants: {
            [record.variant]: {
                platforms: { [record.platform]: { appId: null, projectRoot: custom.projectRoot, exe: custom.exe } },
                modloaders: [customModloader()],
            },
        },
    };
}

function slugify(name: string): string {
    const slug = name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40)
        .replace(/-+$/, '');
    return slug || 'game';
}

const samePath = (a: string, b: string): boolean => resolvePath(a).toLowerCase() === resolvePath(b).toLowerCase();

export function createGamesManager(core: Core, deps: GamesDeps): GamesManager {
    const log = core.logger.child('games');
    const store = deps.catalog;
    const catalog = (): GameDefinition[] => store.current().games;
    let records: GameRecord[] | null = null;
    let loading: Promise<GameRecord[]> | null = null;
    let writeQueue: Promise<unknown> = Promise.resolve();
    let resumed = false;

    const vanilla = new VanillaSessions({
        stateDir: core.paths.stateDir,
        logger: log,
        mods: { disableAll: (id) => core.mods.disableAll(id), enable: (id, keys) => core.mods.enable(id, keys) },
        runningImages: () => deps.runningImages(),
        onRestored: () => void emitChanged(),
        pollMs: deps.vanillaPollMs,
    });

    const load = async (force = false): Promise<GameRecord[]> => {
        if (records && !force) return records;
        loading ??= (async () => {
            const knownKeys = new Set(catalog().map((game) => game.key));
            const loaded = await loadGameRecords(core.paths.stateDir, knownKeys, () => readLegacyStore(core.paths.userData, '[dek.ue.appdata]'));
            records = loaded.games;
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

    /** Serialises read-modify-write of the records. */
    const mutate = <T>(change: (current: GameRecord[]) => Promise<{ next: GameRecord[]; result: T }>): Promise<T> => {
        const run = writeQueue.then(async () => {
            const { next, result } = await change(await load());
            await saveGameRecords(core.paths.stateDir, next);
            records = next;
            return result;
        });
        writeQueue = run.catch(() => undefined);
        return run;
    };

    const definitionFor = (record: GameRecord): GameDefinition | null => {
        if (record.custom) return customDefinition(record, record.custom);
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
            paths: await buildGamePaths(record.path, record.platform, target),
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
            custom: !!record.custom,
            path: record.path,
            valid: resolved !== null,
            modloaders,
            installedModCount: counts.installed,
            enabledModCount: counts.enabled,
        };
    };

    const list = async (): Promise<ManagedGame[]> => Promise.all((await load()).map(toManaged));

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

    const buildCustomRecord = async (path: string, custom: { name: string; nexusSlug: string | null }, existing: GameRecord[]): Promise<GameRecord> => {
        const layout = await detectCustomLayout(path);
        if (!layout) {
            throw new AppError(
                'GAME_INVALID',
                'This folder does not look like an Unreal Engine game. Pick the folder that contains the game exe and the <Project>/Content/Paks folder.',
            );
        }
        const base = `custom-${slugify(custom.name)}`;
        let gameKey = base;
        for (let n = 2; existing.some((g) => g.gameKey === gameKey && !samePath(g.path, path)); n++) gameKey = `${base}-${n}`;
        return {
            id: managedGameId(gameKey, layout.platform, 'game'),
            gameKey,
            platform: layout.platform,
            variant: 'game',
            path,
            custom: { name: custom.name.trim(), nexusSlug: custom.nexusSlug?.trim() || null, projectRoot: layout.projectRoot, exe: layout.exe },
        };
    };

    const manager: GamesManager = {
        list,

        async resolve(gameId) {
            return resolveRecord(await find(gameId));
        },

        async findByNexusSlug(slug) {
            const wanted = slug.toLowerCase();
            const matches = (await list()).filter((game) => game.nexusSlug?.toLowerCase() === wanted);
            const activeId = core.settings.get().activeGameId;
            return matches.find((g) => g.id === activeId) ?? matches.find((g) => g.valid) ?? matches[0] ?? null;
        },

        async launch(gameId, options) {
            await load();
            const game = await manager.resolve(gameId);
            if (options?.vanilla) {
                await vanilla.start(gameId, await gameImageNames(game), () => launchResolved(game));
                await emitChanged();
                return;
            }
            if (vanilla.isWatching(gameId)) throw new AppError('BUSY', `${game.name} is still running in vanilla mode.`);
            // A leftover vanilla session (app closed while playing) is restored before a normal launch.
            await vanilla.restore(gameId);
            await launchResolved(game);
        },

        async refresh() {
            await load(true);
            await emitChanged();
        },

        catalog: () => [...catalog()],

        async reloadCatalog() {
            const loaded = store.reload();
            core.events.emit('catalog.changed', [...loaded.games]);
            // Managed games may resolve differently now (or not at all: they then show as invalid).
            await emitChanged();
            if (loaded.problems.length > 0) throw new AppError('INVALID_ARGS', summarizeProblems(loaded.problems));
            return [...loaded.games];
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

        async add({ path, custom }) {
            const root = resolvePath(path.trim());
            if (!(await isDirectory(root))) throw new AppError('GAME_INVALID', `Folder not found: ${root}`);
            const added = await mutate(async (current) => {
                const match = await matchCatalog(root, catalog());
                let record: GameRecord;
                if (match) {
                    record = { id: managedGameId(match.definition.key, match.platform, match.variant), gameKey: match.definition.key, platform: match.platform, variant: match.variant, path: root };
                } else if (custom) {
                    record = await buildCustomRecord(root, custom, current);
                } else {
                    throw new AppError(
                        'GAME_INVALID',
                        'No supported game was found in this folder. Pick the folder that contains the game exe, or add it as a custom Unreal game.',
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

        dispose() {
            vanilla.dispose();
        },
    };
    return manager;
}
