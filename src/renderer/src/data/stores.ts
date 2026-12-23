/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/data/stores.ts
* 
* Zustand stores for UI-only state such as activity panel, window maximize and onboarding dismissal.
* 
*/
import { create } from 'zustand';
import type { NxmRequest, PlanDownloads } from '@shared/types';

/** UI state that is not server data. */
interface UiState {
    activityOpen: boolean;
    maximized: boolean;
    /** Set when the user skipped onboarding this session, so we don't redirect again. */
    onboardingDismissed: boolean;
    setActivityOpen: (open: boolean) => void;
    toggleActivity: () => void;
    setMaximized: (maximized: boolean) => void;
    dismissOnboarding: () => void;
}

export const useUiStore = create<UiState>((set) => ({
    activityOpen: false,
    maximized: false,
    onboardingDismissed: false,
    setActivityOpen: (activityOpen) => set({ activityOpen }),
    toggleActivity: () => set((s) => ({ activityOpen: !s.activityOpen })),
    setMaximized: (maximized) => set({ maximized }),
    dismissOnboarding: () => set({ onboardingDismissed: true }),
}));

/** Opens the Activity dialog, from anywhere (also outside React). */
export const openActivity = (): void => useUiStore.getState().setActivityOpen(true);

/** nxm:// links waiting for the user's decision (filled by EventBridge). */
interface NxmState {
    queue: NxmRequest[];
    add: (requests: NxmRequest[]) => void;
    remove: (token: string) => void;
}

export const useNxmStore = create<NxmState>((set) => ({
    queue: [],
    add: (requests) =>
        set((s) => {
            const known = new Set(s.queue.map((r) => r.token));
            return { queue: [...s.queue, ...requests.filter((r) => !known.has(r.token))] };
        }),
    remove: (token) => set((s) => ({ queue: s.queue.filter((r) => r.token !== token) })),
}));

/**
 * Where the files stand that a collection preview waits for (the ones the user downloads from the mod
 * pages), by plan: what `mods.watchPlan` answered, then kept current by EventBridge.
 */
export const usePlanDownloads = create<{ byPlan: Record<string, PlanDownloads>; set: (downloads: PlanDownloads) => void; forget: (planId: string) => void }>((set) => ({
    byPlan: {},
    set: (downloads) => set((s) => ({ byPlan: { ...s.byPlan, [downloads.planId]: downloads } })),
    forget: (planId) =>
        set((s) => {
            const { [planId]: _gone, ...rest } = s.byPlan;
            return { byPlan: rest };
        }),
}));

/** A dropped mod archive waiting for the Mods page to open its install dialog (set by GlobalDrop). */
export const useDroppedModArchive = create<{ path: string | null; set: (path: string | null) => void }>((set) => ({
    path: null,
    set: (path) => set({ path }),
}));
