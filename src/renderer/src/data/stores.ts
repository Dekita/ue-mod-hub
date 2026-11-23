import { create } from 'zustand';
import type { NxmRequest } from '@shared/types';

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
