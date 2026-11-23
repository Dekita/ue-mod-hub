import { AppError } from '@shared/errors';
import type { CachedArchive, InstallTarget, InstalledMod, JobRef, LocalArchivePreview, ModListPlan, ModUpdate, VerifyReport } from '@shared/types';
import type { Core, ModsService } from '../core';
import { createModsContext } from './context';
import type { ModsContext } from './context';
import { loadManifest } from './installer';
import { applyModPlan, exportModList, planEntries, planFromServer, planFromText } from './lists';
import type { ApplyPlanArgs } from './lists';
import {
    checkLocalArchive,
    checkModUpdates,
    countMods,
    disableAllMods,
    installLocalArchive,
    installNexusMod,
    listMods,
    previewLocalArchive,
    repairMod,
    setManyEnabled,
    setModEnabled,
    uninstallMod,
    verifyMods,
} from './operations';
import type { InstallNexusArgs } from './operations';

/** Everything the mods.* handlers need; `ModsService` is the part other modules use. */
export interface FullModsService extends ModsService {
    installNexus(args: InstallNexusArgs): Promise<JobRef>;
    previewLocal(args: { gameId: string; archivePath: string; target?: InstallTarget }): Promise<LocalArchivePreview>;
    installLocal(args: { gameId: string; archivePath: string; name?: string; target?: InstallTarget }): Promise<JobRef>;
    uninstall(gameId: string, modKey: string): Promise<void>;
    setEnabled(gameId: string, modKey: string, enabled: boolean): Promise<void>;
    setAllEnabled(gameId: string, enabled: boolean): Promise<void>;
    verify(gameId: string, modKey?: string): Promise<VerifyReport[]>;
    repair(gameId: string, modKey: string): Promise<JobRef>;
    checkUpdates(gameId: string): Promise<ModUpdate[]>;
    exportList(gameId: string): Promise<{ json: string }>;
    gameKeyOf(gameId: string): Promise<string>;
    planFromText(gameId: string, text: string, title: string): Promise<ModListPlan>;
    planFromServer(gameId: string, serverId: string, includeOptional: boolean): Promise<ModListPlan>;
    applyPlan(args: ApplyPlanArgs): Promise<JobRef>;
    cacheDelete(archiveId: string): Promise<void>;
    cacheClearUnused(): Promise<{ freedBytes: number }>;
    /** Validates a renderer-supplied archive path (read-only use). */
    checkLocalArchive(archivePath: string): Promise<string>;
}

/** Lower-cased cache ref → mod keys (any managed game) installed from it. */
async function archivesInUse(m: ModsContext): Promise<{ inUse: Map<string, string[]>; gameIds: string[] }> {
    const inUse = new Map<string, string[]>();
    const gameIds: string[] = [];
    for (const managed of await m.core.games.list()) {
        if (!managed.valid) continue;
        try {
            const { ctx } = await m.resolveGame(managed.id);
            gameIds.push(managed.id);
            for (const record of (await loadManifest(ctx)).mods) {
                if (!record.archive) continue;
                const key = record.archive.ref.toLowerCase();
                inUse.set(key, [...(inUse.get(key) ?? []), record.key]);
            }
        } catch (error) {
            m.log.warn(`could not read mods of ${managed.id}`, error);
        }
    }
    return { inUse, gameIds };
}

export function createFullModsService(core: Core): FullModsService {
    const m = createModsContext(core);

    return {
        list: (gameId): Promise<InstalledMod[]> => listMods(m, gameId),
        counts: (gameId) => countMods(m, gameId),
        disableAll: (gameId) => disableAllMods(m, gameId),
        async enable(gameId, modKeys) {
            const { error } = await setManyEnabled(m, gameId, true, modKeys);
            if (error) throw error;
        },
        planFromEntries: ({ gameId, title, entries }) => planEntries(m, gameId, title, entries),
        async cacheList(): Promise<CachedArchive[]> {
            return m.cache.list((await archivesInUse(m)).inUse);
        },

        installNexus: (args) => installNexusMod(m, args),
        previewLocal: (args) => previewLocalArchive(m, args),
        installLocal: (args) => installLocalArchive(m, args),
        uninstall: (gameId, modKey) => uninstallMod(m, gameId, modKey),
        setEnabled: (gameId, modKey, enabled) => setModEnabled(m, gameId, modKey, enabled),
        async setAllEnabled(gameId, enabled) {
            const { error } = await setManyEnabled(m, gameId, enabled);
            if (error) throw error;
        },
        verify: (gameId, modKey) => verifyMods(m, gameId, modKey),
        repair: async (gameId, modKey) => repairMod(m, gameId, modKey),
        checkUpdates: (gameId) => checkModUpdates(m, gameId),
        exportList: (gameId) => exportModList(m, gameId),
        async gameKeyOf(gameId) {
            return (await m.resolveGame(gameId)).game.gameKey;
        },
        planFromText: (gameId, text, title) => planFromText(m, gameId, text, title),
        planFromServer: (gameId, serverId, includeOptional) => planFromServer(m, gameId, serverId, includeOptional),
        applyPlan: async (args) => applyModPlan(m, args),

        async cacheDelete(archiveId) {
            const ref = await m.cache.refForId(archiveId);
            if (!ref) throw new AppError('NOT_FOUND', 'That archive is no longer in the cache');
            await m.cache.delete(ref);
            // Mods installed from it now report archiveAvailable: false.
            for (const gameId of (await archivesInUse(m)).gameIds) core.events.emit('mods.changed', { gameId });
        },
        async cacheClearUnused() {
            const freedBytes = await m.cache.deleteUnused((await archivesInUse(m)).inUse);
            return { freedBytes };
        },
        checkLocalArchive: (archivePath) => checkLocalArchive(m, archivePath),
    };
}
