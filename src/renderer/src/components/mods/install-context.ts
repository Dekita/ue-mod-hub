import { useMemo } from 'react';
import { create } from 'zustand';
import type { InstalledMod, ManagedGame } from '@shared/types';
import { skipToken, useCommandQuery, useNexusState, useSettings } from '@/data';

/** What decides how a Nexus file can be installed for the active game. */
export interface InstallContext {
    game: ManagedGame;
    hasKey: boolean;
    isPremium: boolean;
    /** The app handles nxm:// links ("Mod manager download"). */
    nxmLinks: boolean;
    /** Installed mods by Nexus mod id. */
    installed: ReadonlyMap<number, InstalledMod>;
    /** `${modId}:${fileId}` of archives already in the download cache for this game. */
    cached: ReadonlySet<string>;
}

export function useInstallContext(game: ManagedGame): InstallContext {
    const nexus = useNexusState().data;
    const nxmLinks = useSettings().data?.integrations.nxmLinks ?? true;
    const mods = useCommandQuery('mods.list', { gameId: game.id }).data;
    const cache = useCommandQuery('mods.cacheList', game.nexusSlug ? undefined : skipToken).data;
    const installed = useMemo(() => new Map((mods ?? []).filter((m) => m.nexus).map((m) => [m.nexus?.modId ?? 0, m])), [mods]);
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
        () => ({ game, hasKey: nexus?.hasKey ?? false, isPremium: nexus?.account?.isPremium ?? false, nxmLinks, installed, cached }),
        [game, nexus?.hasKey, nexus?.account?.isPremium, nxmLinks, installed, cached],
    );
}

/** True when this file can be installed from inside the app without a nxm:// link. */
export function canInstallDirectly(ctx: InstallContext, modId: number, fileId: number): boolean {
    return ctx.hasKey && (ctx.isPremium || ctx.cached.has(`${modId}:${fileId}`));
}

/** Adult pictures the user chose to see this session (shared by cards and the details dialog). */
export const useAdultReveal = create<{ revealed: ReadonlySet<number>; reveal: (modId: number) => void }>((set) => ({
    revealed: new Set(),
    reveal: (modId) => set((s) => ({ revealed: new Set([...s.revealed, modId]) })),
}));
