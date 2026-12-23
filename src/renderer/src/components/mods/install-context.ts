/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/install-context.ts
* 
* Determines how a Nexus file can be installed for the active game and tracks adult-content reveals.
* 
*/
import { useMemo } from 'react';
import type { InstalledMod, ManagedGame, NexusFile } from '@shared/types';
import { skipToken, useCommandQuery, useNexusState, useSettings } from '@/data';

/** What decides how a Nexus file can be installed for the active game. */
export interface InstallContext {
    game: ManagedGame;
    hasKey: boolean;
    isPremium: boolean;
    /** The app handles nxm:// links ("Mod manager download"). */
    nxmLinks: boolean;
    /** Installed mods by Nexus mod id: the mod's main file (or, with none, the first file installed from it). */
    installed: ReadonlyMap<number, InstalledMod>;
    /** Every installed file of each Nexus mod (a page can have several installed side by side). */
    installedFiles: ReadonlyMap<number, readonly InstalledMod[]>;
    /** `${modId}:${fileId}` of archives already in the download cache for this game. */
    cached: ReadonlySet<string>;
}

export function useInstallContext(game: ManagedGame): InstallContext {
    const nexus = useNexusState().data;
    const nxmLinks = useSettings().data?.integrations.nxmLinks ?? true;
    const mods = useCommandQuery('mods.list', { gameId: game.id }).data;
    const cache = useCommandQuery('mods.cacheList', game.nexusSlug ? undefined : skipToken).data;
    const installedFiles = useMemo(() => groupByModId(mods ?? []), [mods]);
    const installed = useMemo(() => new Map([...installedFiles].map(([modId, list]) => [modId, list.find((m) => m.key === `nexus:${modId}`) ?? list[0]!])), [installedFiles]);
    const cached = useMemo(
        () =>
            new Set(
                (cache ?? [])
                    .filter((a) => a.modId !== null && a.fileId !== null && (a.gameKey === null || a.gameKey === game.gameKey))
                    .map((a) => `${a.modId}:${a.fileId}`),
            ),
        [cache, game.gameKey],
    );
    return useMemo(
        () => ({ game, hasKey: nexus?.hasKey ?? false, isPremium: nexus?.account?.isPremium ?? false, nxmLinks, installed, installedFiles, cached }),
        [game, nexus?.hasKey, nexus?.account?.isPremium, nxmLinks, installed, installedFiles, cached],
    );
}

export function groupByModId(mods: readonly InstalledMod[]): Map<number, InstalledMod[]> {
    const byMod = new Map<number, InstalledMod[]>();
    for (const mod of mods) {
        if (!mod.nexus) continue;
        const list = byMod.get(mod.nexus.modId);
        if (list) list.push(mod);
        else byMod.set(mod.nexus.modId, [mod]);
    }
    return byMod;
}

/** The installed record of this exact file, if it is installed. */
export function installedFile(ctx: Pick<InstallContext, 'installedFiles'>, modId: number, fileId: number | null): InstalledMod | undefined {
    return fileId === null ? undefined : ctx.installedFiles.get(modId)?.find((m) => m.nexus?.fileId === fileId);
}

/** Optional and miscellaneous files install next to the main file instead of replacing it (as the app does). */
export const isAddOnCategory = (category: NexusFile['category'] | undefined): boolean => category === 'optional' || category === 'miscellaneous';

/** True when this file can be installed from inside the app without a nxm:// link. */
export function canInstallDirectly(ctx: InstallContext, modId: number, fileId: number): boolean {
    return ctx.hasKey && (ctx.isPremium || ctx.cached.has(`${modId}:${fileId}`));
}

