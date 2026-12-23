/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/data/checks.ts
* 
* Remembers per game whether the user ran the update check and the file verification on the Installed tab,
* and which game build's "game updated" notice the user dismissed.
* 
*/
import { create } from 'zustand';

/** Per-game "the user asked for this" flags, so results survive tab switches but never auto-run. */
export const useChecks = create<{
    updates: Record<string, boolean>;
    verify: Record<string, boolean>;
    set: (kind: 'updates' | 'verify', gameId: string, on: boolean) => void;
    /** The game's loader versions the loader check last answered for ("ue4ss:3.0.1|dna:"), so a change is noticed across tab switches. */
    loaders: Record<string, string>;
    noteLoaders: (gameId: string, versions: string) => void;
    /** A game whose Check for Updates dialog should open (from the startup check's message). */
    openFor: string | null;
    requestOpen: (gameId: string | null) => void;
}>((set) => ({
    updates: {},
    verify: {},
    set: (kind, gameId, on) => set((s) => ({ [kind]: { ...s[kind], [gameId]: on } })),
    loaders: {},
    noteLoaders: (gameId, versions) => set((s) => ({ loaders: { ...s.loaders, [gameId]: versions } })),
    openFor: null,
    requestOpen: (gameId) => set({ openFor: gameId }),
}));

const DISMISSED_KEY = 'umh.mods.gameUpdatedDismissed';

function readDismissed(): Record<string, string> {
    try {
        const parsed: unknown = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? 'null');
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
        return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
    } catch {
        return {};
    }
}

/**
 * The game build whose "game updated since…" notice was dismissed, per game. A newer build brings
 * the notice back. Kept in localStorage when it is available; in memory otherwise.
 */
export const useDismissedBuild = create<{ dismissed: Record<string, string>; dismiss: (gameId: string, buildId: string) => void }>((set) => ({
    dismissed: readDismissed(),
    dismiss: (gameId, buildId) =>
        set((s) => {
            const dismissed = { ...s.dismissed, [gameId]: buildId };
            try {
                localStorage.setItem(DISMISSED_KEY, JSON.stringify(dismissed));
            } catch {
                // Storage blocked: the dismissal lasts for this session.
            }
            return { dismissed };
        }),
}));
