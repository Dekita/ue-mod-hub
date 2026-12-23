/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/service.ts
* 
* Assembles the full mods service with everything the mods IPC handlers need beyond the public
* interface.
* 
*/
import { AppError } from '@shared/errors';
import type { CachedArchive, GameConfigArchiveInfo, InstallTarget, CollectionPlan, CollectionPublishPreview, CollectionSwitchOutcome, InstalledMod, JobRef, LocalArchivePreview, ModMissingRequirements, ModUpdate, PlanDownloads, RequirementStatus, VerifyReport } from '@shared/types';
import type { ModsService } from '../core';
import type { ModsCore } from './context';
import { createModsContext } from './context';
import type { ModsContext } from './context';
import { loadManifest } from './installer';
import { writeManifest } from './store/manifest';
import type { LoaderInstall } from './store/cache';
import { readRecord } from '../modloader/record';
import { isDirectory } from '../base/fs';
import { applyModPlan, exportCollection, planCollection, planFromText, switchCollection } from './lists/lists';
import type { ApplyPlanArgs } from './lists/lists';
import { claimNxmLink, unwatchPlan, watchPlan } from './lists/downloads';
import { planFromNexus } from './lists/nexus-collection';
import { checkModUpdates, countMods, disableAllMods, listMods, repairMod, setManyEnabled, setModEnabled, uninstallMod, verifyMods } from './operations';
import { checkLocalArchive, discardGameConfigFromNxm, inspectGameConfigFromNxm, installGameConfigFromNxm, installLocalArchive, installNexusMod, previewLocalArchive } from './installs';
import type { InstallNexusArgs } from './installs';
import { createSavedCollections } from './lists/saved';
import type { SavedCollections } from './lists/saved';
import { publishCollection, publishPreview } from './lists/publish';
import type { PublishesRunning } from './lists/publish';
import { missingRequirements, requirementsFor } from './requirements';

/** Everything the mods.* handlers need; `ModsService` is the part other modules use. */
export interface FullModsService extends ModsService {
    installNexus(args: InstallNexusArgs): Promise<JobRef>;
    /** Downloads the link's file and says what config it is, without installing it. */
    inspectGameConfigNxm(token: string): Promise<GameConfigArchiveInfo>;
    /** Installs the link's file as a game config; an installed config of the same game is only replaced with `replace`. */
    installGameConfigNxm(token: string, replace: boolean): Promise<GameConfigArchiveInfo>;
    discardGameConfigNxm(token: string): Promise<void>;
    previewLocal(args: { gameId: string; archivePath: string; target?: InstallTarget }): Promise<LocalArchivePreview>;
    installLocal(args: { gameId: string; archivePath: string; name?: string; target?: InstallTarget; overwriteManaged?: boolean }): Promise<JobRef>;
    uninstall(gameId: string, modKey: string): Promise<void>;
    setEnabled(gameId: string, modKey: string, enabled: boolean): Promise<void>;
    setAllEnabled(gameId: string, enabled: boolean): Promise<void>;
    /** The collections saved in the app for each game. */
    collections: SavedCollections;
    /** Switches to a saved collection at once, or gives the plan to preview when something has to be installed. */
    switchCollection(gameId: string, name: string): Promise<CollectionSwitchOutcome>;
    verify(gameId: string, modKey?: string): Promise<VerifyReport[]>;
    repair(gameId: string, modKey: string): Promise<JobRef>;
    checkUpdates(gameId: string): Promise<ModUpdate[]>;
    /** A Nexus mod's listed requirements, checked against the game. */
    requirements(gameId: string, modId: number, refresh?: boolean): Promise<RequirementStatus[]>;
    /** Installed mods of the game whose requirements are not installed. */
    missingRequirements(gameId: string): Promise<ModMissingRequirements[]>;
    /** A saved collection as the text of a collection file, and its name (for the file's). */
    exportCollection(gameId: string, name: string): Promise<{ json: string; name: string }>;
    /** What publishing a saved collection to Nexus Mods would send. Nothing is created or uploaded. */
    publishPreview(gameId: string, name: string): Promise<CollectionPublishPreview>;
    /** Uploads a saved collection to Nexus Mods and creates a draft there (a new revision when it was published before). */
    publishCollection(gameId: string, name: string): JobRef;
    gameKeyOf(gameId: string): Promise<string>;
    /** Plans a collection read from text (a file, a paste); `label` names it when it has no name of its own. */
    planFromText(gameId: string, text: string, label: string): Promise<CollectionPlan>;
    /** Plans a collection published on Nexus Mods (`revision` null: the newest published). */
    planFromNexus(gameId: string, slug: string, revision: number | null): Promise<CollectionPlan>;
    applyPlan(args: ApplyPlanArgs): Promise<JobRef>;
    /** Takes "Mod Manager Download" links for the plan's files until it is applied or `unwatchPlan`. */
    watchPlan(planId: string): PlanDownloads;
    unwatchPlan(planId: string): void;
    cacheDelete(archiveId: string): Promise<void>;
    cacheClearUnused(gameKey?: string): Promise<{ freedBytes: number }>;
    /** Validates a renderer-supplied archive path (read-only use). */
    checkLocalArchive(archivePath: string): Promise<string>;
    /** Once, after updating: moves downloads in older layouts into the cache's game folders and points mod records at them. */
    migrateLegacyDownloads(): Promise<number>;
}

/**
 * The mod loaders and parts each managed game has installed (from its loader record). Games whose
 * record could not be read are named in `unread`.
 */
async function loaderInstalls(m: ModsContext): Promise<{ installs: LoaderInstall[]; unread: string[] }> {
    const installs: LoaderInstall[] = [];
    const unread: string[] = [];
    for (const managed of await m.core.games.summaries()) {
        try {
            const { game } = await m.resolveGame(managed.id);
            const record = await readRecord(game.paths.root);
            for (const loader of ['ue4ss', 'dna'] as const) {
                const version = record?.loaders[loader]?.installedVersion;
                if (version) installs.push({ gameKey: game.gameKey, loader, part: null, version });
                for (const [part, entry] of Object.entries(record?.parts?.[loader] ?? {})) {
                    if (entry?.installedVersion) installs.push({ gameKey: game.gameKey, loader, part, version: entry.installedVersion });
                }
            }
        } catch (error) {
            m.log.warn(`could not read the mod loaders of ${managed.id}`, error);
            unread.push(managed.name);
        }
    }
    return { installs, unread };
}

/**
 * Lower-cased cache ref → what uses it: mod keys (any managed game), or the loader a game has installed from it.
 * `unread` names the games whose mods or loaders could not be read (the folder is gone or not
 * reachable, a record is locked or from a newer version): what they use is unknown, so `inUse` is
 * incomplete and nothing may be deleted on its word.
 */
async function archivesInUse(m: ModsContext): Promise<{ inUse: Map<string, string[]>; gameIds: string[]; unread: string[] }> {
    const inUse = new Map<string, string[]>();
    const gameIds: string[] = [];
    const unread = new Set<string>();
    for (const managed of await m.core.games.summaries()) {
        try {
            const { ctx } = await m.resolveGame(managed.id);
            // A game folder that is not there would read as "no mods installed".
            if (!(await isDirectory(ctx.root))) throw new AppError('GAME_INVALID', `The game folder is missing: ${ctx.root}`);
            gameIds.push(managed.id);
            for (const record of (await loadManifest(ctx)).mods) {
                if (!record.archive) continue;
                const key = m.cache.resolveRef(record.archive.ref).toLowerCase();
                inUse.set(key, [...(inUse.get(key) ?? []), record.key]);
            }
        } catch (error) {
            m.log.warn(`could not read mods of ${managed.id}`, error);
            unread.add(managed.name);
        }
    }
    const loaders = await loaderInstalls(m);
    for (const name of loaders.unread) unread.add(name);
    for (const ref of await m.cache.loaderRefsInUse(loaders.installs)) {
        const key = ref.toLowerCase();
        inUse.set(key, [...(inUse.get(key) ?? []), 'loader']);
    }
    return { inUse, gameIds, unread: [...unread] };
}

export function createFullModsService(core: ModsCore): FullModsService {
    const m = createModsContext(core);
    const collections = createSavedCollections(m, core.paths.stateDir);
    // A mod file's link that a collection preview waits for goes to that preview, not to a prompt.
    core.nexus.claimNxmWith((request) => claimNxmLink(m, request));
    const publishing: PublishesRunning = new Set();

    return {
        list: (gameId): Promise<InstalledMod[]> => listMods(m, gameId),
        counts: (gameId) => countMods(m, gameId),
        disableAll: (gameId) => disableAllMods(m, gameId),
        async enable(gameId, modKeys) {
            const { failed, error } = await setManyEnabled(m, gameId, true, modKeys);
            if (error) m.log.warn(`${failed.length} mod(s) of ${gameId} could not be re-enabled`, error);
            return { failed };
        },
        planFromEntries: ({ gameId, title, entries }) => planCollection(m, gameId, { gameKey: null, info: null, loaders: [], mods: entries, local: [] }, { label: title }),
        async cacheList(): Promise<CachedArchive[]> {
            return m.cache.list((await archivesInUse(m)).inUse);
        },

        installNexus: (args) => installNexusMod(m, args),
        inspectGameConfigNxm: (token) => inspectGameConfigFromNxm(m, token),
        installGameConfigNxm: (token, replace) => installGameConfigFromNxm(m, token, replace),
        discardGameConfigNxm: (token) => discardGameConfigFromNxm(m, token),
        previewLocal: (args) => previewLocalArchive(m, args),
        installLocal: (args) => installLocalArchive(m, args),
        uninstall: (gameId, modKey) => uninstallMod(m, gameId, modKey),
        setEnabled: (gameId, modKey, enabled) => setModEnabled(m, gameId, modKey, enabled),
        async setAllEnabled(gameId, enabled) {
            const { error } = await setManyEnabled(m, gameId, enabled);
            if (error) throw error;
        },
        collections,
        switchCollection: (gameId, name) => switchCollection(m, collections, gameId, name),
        loaderArchives: {
            find: (query) => m.cache.findLoader(query),
            target: (query, fileName) => m.cache.loaderTarget(query, fileName),
            register: (query, file) => m.cache.registerLoader(query, file),
        },
        async migrateLegacyDownloads() {
            const gameOfSlug = (slug: string): string | null => core.games.catalog().find((d) => d.nexusSlug?.toLowerCase() === slug.toLowerCase())?.key ?? null;
            const moved = await m.cache.migrateLayout(gameOfSlug, (await loaderInstalls(m)).installs);
            if (moved.size === 0) return 0;
            m.log.info(`moved ${moved.size} downloaded archive(s) into the cache's game folders`);
            for (const managed of await core.games.summaries()) {
                try {
                    await m.locked(managed.id, async () => {
                        const { ctx } = await m.resolveGame(managed.id);
                        const manifest = await loadManifest(ctx);
                        let changed = false;
                        const mods = manifest.mods.map((record) => {
                            const ref = record.archive ? moved.get(record.archive.ref.toLowerCase()) : undefined;
                            if (!ref || !record.archive) return record;
                            changed = true;
                            return { ...record, archive: { ...record.archive, ref } };
                        });
                        if (changed) await writeManifest(ctx.root, { ...manifest, mods });
                    });
                } catch (error) {
                    // The old names still resolve through the cache's aliases; this only tidies the records.
                    m.log.warn(`could not update the mod records of ${managed.id}`, error);
                }
            }
            return moved.size;
        },
        verify: (gameId, modKey) => verifyMods(m, gameId, modKey),
        repair: async (gameId, modKey) => repairMod(m, gameId, modKey),
        checkUpdates: (gameId) => checkModUpdates(m, gameId),
        requirements: (gameId, modId, refresh) => requirementsFor(m, gameId, modId, refresh),
        missingRequirements: (gameId) => missingRequirements(m, gameId),
        exportCollection: (gameId, name) => exportCollection(m, collections, gameId, name),
        publishPreview: (gameId, name) => publishPreview(m, collections, gameId, name),
        publishCollection: (gameId, name) => publishCollection(m, collections, publishing, gameId, name),
        async gameKeyOf(gameId) {
            return (await m.resolveGame(gameId)).game.gameKey;
        },
        planFromText: (gameId, text, label) => planFromText(m, gameId, text, label),
        planFromNexus: (gameId, slug, revision) => planFromNexus(m, gameId, slug, revision),
        applyPlan: async (args) => applyModPlan(m, collections, args),
        watchPlan: (planId) => watchPlan(m, planId),
        unwatchPlan: (planId) => unwatchPlan(m, planId),

        async cacheDelete(archiveId) {
            const ref = await m.cache.refForId(archiveId);
            if (!ref) throw new AppError('NOT_FOUND', 'That archive is no longer in the cache');
            await m.cache.delete(ref);
            // Mods installed from it now report archiveAvailable: false.
            for (const gameId of (await archivesInUse(m)).gameIds) core.events.emit('mods.changed', { gameId });
        },
        async cacheClearUnused(gameKey) {
            const { inUse, unread } = await archivesInUse(m);
            // Without every game's list, "unused" cannot be told from "used by a game that could not be read".
            if (unread.length > 0) {
                throw new AppError(
                    'IO',
                    `Nothing was deleted: the mods of ${unread.join(', ')} could not be read, so their downloads cannot be told from unused ones. Make the game folder available again or remove the game from the app, then try again.`,
                );
            }
            const freedBytes = await m.cache.deleteUnused(inUse, gameKey);
            return { freedBytes };
        },
        checkLocalArchive: (archivePath) => checkLocalArchive(m, archivePath),
    };
}
