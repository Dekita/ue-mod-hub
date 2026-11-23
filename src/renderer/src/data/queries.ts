/** Convenience hooks for data the shell and many screens need. */
import { useQueryClient } from '@tanstack/react-query';
import type { ManagedGame, Settings, SettingsPatch } from '@shared/types';
import { useCommandMutation, useCommandQuery } from './hooks';
import { queryKeys } from './keys';

export const useAppInfo = () => useCommandQuery('app.getInfo');
export const useSettings = () => useCommandQuery('settings.get');
export const useGames = () => useCommandQuery('games.list');
export const useGameCatalog = () => useCommandQuery('games.catalog');
export const useJobs = () => useCommandQuery('jobs.list');
export const useNexusState = () => useCommandQuery('nexus.state');
export const useUpdaterState = () => useCommandQuery('updater.state');

/** The active managed game (or null), with loading state. */
export function useActiveGame(): { game: ManagedGame | null; games: ManagedGame[]; isLoading: boolean } {
    const settings = useSettings();
    const games = useGames();
    const list = games.data ?? [];
    const game = list.find((g) => g.id === settings.data?.activeGameId) ?? null;
    return { game, games: list, isLoading: settings.isLoading || games.isLoading };
}

function mergeSettings(current: Settings, patch: SettingsPatch): Settings {
    return {
        ...current,
        ...(patch.locale !== undefined ? { locale: patch.locale } : null),
        ...(patch.devtools !== undefined ? { devtools: patch.devtools } : null),
        appearance: { ...current.appearance, ...patch.appearance },
        startup: { ...current.startup, ...patch.startup },
        integrations: { ...current.integrations, ...patch.integrations },
        updates: { ...current.updates, ...patch.updates },
    };
}

/**
 * Updates settings with an optimistic cache write (switches and sliders feel instant) and rolls
 * back if main rejects the patch.
 */
export function useUpdateSettings() {
    const queryClient = useQueryClient();
    const key = queryKeys.command('settings.get');
    const mutation = useCommandMutation('settings.update', {
        onSuccess: (settings) => queryClient.setQueryData(key, settings),
        onError: () => void queryClient.invalidateQueries({ queryKey: key }),
    });
    const preview = (patch: SettingsPatch) => {
        const current = queryClient.getQueryData<Settings>(key);
        if (current) queryClient.setQueryData(key, mergeSettings(current, patch));
    };
    return {
        ...mutation,
        /** Applies a patch optimistically and persists it. */
        update: (patch: SettingsPatch) => {
            preview(patch);
            mutation.mutate({ patch });
        },
        /** Applies a patch to the cache only (e.g. while dragging a slider); call `update` to persist. */
        preview,
    };
}

/** Switches the active game (settings.activeGameId updates through settings.changed). */
export function useSetActiveGame() {
    const queryClient = useQueryClient();
    const key = queryKeys.command('settings.get');
    return useCommandMutation('games.setActive', {
        onSuccess: (_result, { gameId }) => {
            const current = queryClient.getQueryData<Settings>(key);
            if (current) queryClient.setQueryData(key, { ...current, activeGameId: gameId });
        },
    });
}
