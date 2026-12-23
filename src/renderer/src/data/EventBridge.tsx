/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/data/EventBridge.tsx
* 
* The one place main → renderer events touch the cache. Mount once inside QueryClientProvider.
* Screens never subscribe to data events themselves; they read queries and get fresh data.
* 
*/
import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Job, NexusState, Settings } from '@shared/types';
import { call, on } from '@/lib/api';
import { toast } from '@/components/ui/Toast';
import { translate } from '@/i18n';
import { isJobActive } from './jobs';
import { queryKeys } from './keys';
import { openActivity, useNxmStore, usePlanDownloads, useUiStore } from './stores';

export function EventBridge() {
    const queryClient = useQueryClient();

    useEffect(() => {
        const set = <T,>(key: readonly unknown[], value: T) => queryClient.setQueryData(key, value);
        const invalidate = (key: readonly unknown[]) => void queryClient.invalidateQueries({ queryKey: key });
        // Marks data stale without refetching: the next mount or refetch reloads it.
        const markStale = (key: readonly unknown[]) => void queryClient.invalidateQueries({ queryKey: key, refetchType: 'none' });
        const locale = () => queryClient.getQueryData<Settings>(queryKeys.command('settings.get'))?.locale ?? 'en';
        // Games with a repair that succeeded since their files were last checked again.
        const repaired = new Set<string | null>();

        const offs = [
            on('settings.changed', (settings) => {
                // A pending settings.update applies its own result; an older snapshot would undo its optimistic value.
                if (queryClient.isMutating({ mutationKey: ['cmd', 'settings.update'] }) === 0) set(queryKeys.command('settings.get'), settings);
            }),
            on('games.changed', (games) => {
                set(queryKeys.command('games.list'), games);
                invalidate(queryKeys.all('games.detect'));
                // A mod loader installed or removed changes which requirements are met.
                invalidate(queryKeys.all('mods.requirements'));
                invalidate(queryKeys.all('mods.missingRequirements'));
            }),
            on('catalog.changed', (catalog) => {
                // Art URLs carry a version, so new images show without a reload.
                set(queryKeys.command('games.catalog'), catalog);
                invalidate(queryKeys.all('games.detect'));
            }),
            on('mods.changed', ({ gameId }) => {
                invalidate(queryKeys.command('mods.list', { gameId }));
                // Which collection is in use follows from which mods are on.
                invalidate(queryKeys.command('mods.collections', { gameId }));
                // A Nexus round trip and a full hash pass are too costly to repeat on every toggle.
                markStale(queryKeys.command('mods.checkUpdates', { gameId }));
                markStale(queryKeys.all('mods.verify'));
                invalidate(queryKeys.all('mods.cacheList'));
                // A mod installed or removed changes which requirements are met (the lists come from main's cache).
                invalidate(queryKeys.all('mods.requirements'));
                invalidate(queryKeys.command('mods.missingRequirements', { gameId }));
            }),
            on('jobs.updated', (job) => {
                const key = queryKeys.command('jobs.list');
                const previous = queryClient.getQueryData<Job[]>(key);
                const before = previous?.find((j) => j.id === job.id);
                const next = previous ? (before ? previous.map((j) => (j.id === job.id ? job : j)) : [...previous, job]) : undefined;
                if (next) set(key, next);
                // Nothing loaded yet: [job] alone would hide every other job, so load the whole list.
                // A list fetch already running may predate this event: restart it (invalidate cancels it).
                if (!previous || queryClient.isFetching({ queryKey: key }) > 0) invalidate(key);
                if (!isJobActive(job) && (!before || isJobActive(before))) {
                    // mods.changed only marks the verify report stale; a finished repair is worth re-checking now.
                    // Once per batch: Repair All starts a repair per mod, and a check after each one
                    // would be a full hash pass of every mod per repaired mod.
                    if (job.kind === 'repair') {
                        if (job.state === 'done') repaired.add(job.gameId);
                        const more = next?.some((j) => j.kind === 'repair' && j.gameId === job.gameId && isJobActive(j)) ?? false;
                        if (!more && repaired.delete(job.gameId)) invalidate(queryKeys.all('mods.verify'));
                    }
                    if (job.state === 'done') toast.success(translate(locale(), 'activity.toastDone', { title: job.title }), { id: `job-${job.id}` });
                    else if (job.state === 'failed')
                        toast.error(translate(locale(), 'activity.toastFailed', { title: job.title }), {
                            id: `job-${job.id}`,
                            description: job.error?.message,
                            action: { label: translate(locale(), 'activity.open'), onClick: openActivity },
                        });
                }
            }),
            on('jobs.removed', ({ jobId }) => {
                const key = queryKeys.command('jobs.list');
                const previous = queryClient.getQueryData<Job[]>(key);
                if (previous) set(key, previous.filter((j) => j.id !== jobId));
            }),
            on('nexus.changed', (state) => {
                const before = queryClient.getQueryData<NexusState>(queryKeys.command('nexus.state'));
                set(queryKeys.command('nexus.state'), state);
                // Rate-limit updates arrive often and change nothing else; a new key or account changes
                // what the API returns (tracked mods, adult content, availability), so reload what used it.
                const sameAccount = before !== undefined && before.hasKey === state.hasKey && before.account?.userId === state.account?.userId;
                if (sameAccount) return;
                invalidate(queryKeys.all('nexus.tracked'));
                invalidate(queryKeys.all('nexus.mod'));
                invalidate(queryKeys.all('nexus.files'));
                // Browsing and galleries carry the key when there is one (adult mods depend on it).
                invalidate(queryKeys.all('nexus.browse'));
                invalidate(queryKeys.all('nexus.media'));
            }),
            on('nxm.received', (request) => useNxmStore.getState().add([request])),
            // Only a preview that is open and waiting keeps these; one that was closed has forgotten its plan.
            on('mods.planDownloads', (downloads) => (usePlanDownloads.getState().byPlan[downloads.planId] ? usePlanDownloads.getState().set(downloads) : undefined)),
            on('logs.changed', ({ source, gameId }) => {
                invalidate(queryKeys.command('logs.read', gameId ? { source, gameId } : { source }));
            }),
            on('updater.changed', (state) => set(queryKeys.command('updater.state'), state)),
            on('window.maximized', ({ maximized }) => useUiStore.getState().setMaximized(maximized)),
        ];

        // Links that arrived before the UI was ready (including the one that launched the app).
        call('nxm.pending')
            .then((pending) => useNxmStore.getState().add(pending))
            .catch(() => undefined);

        return () => {
            for (const off of offs) off();
        };
    }, [queryClient]);

    return null;
}
