/**
 * The one place main → renderer events touch the cache. Mount once inside QueryClientProvider.
 * Screens never subscribe to data events themselves; they read queries and get fresh data.
 */
import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Job, Settings } from '@shared/types';
import { call, on } from '@/lib/api';
import { toast } from '@/components/ui/Toast';
import { translate } from '@/i18n';
import { queryKeys } from './keys';
import { useNxmStore, useUiStore } from './stores';

const FINISHED = new Set<Job['state']>(['done', 'failed', 'cancelled']);

export function EventBridge() {
    const queryClient = useQueryClient();

    useEffect(() => {
        const set = <T,>(key: readonly unknown[], value: T) => queryClient.setQueryData(key, value);
        const invalidate = (key: readonly unknown[]) => void queryClient.invalidateQueries({ queryKey: key });
        const locale = () => queryClient.getQueryData<Settings>(queryKeys.command('settings.get'))?.locale ?? 'en';

        const offs = [
            on('settings.changed', (settings) => {
                // A pending settings.update applies its own result; an older snapshot would undo its optimistic value.
                if (queryClient.isMutating({ mutationKey: ['cmd', 'settings.update'] }) === 0) set(queryKeys.command('settings.get'), settings);
            }),
            on('games.changed', (games) => {
                set(queryKeys.command('games.list'), games);
                invalidate(queryKeys.all('games.detect'));
            }),
            on('catalog.changed', (catalog) => {
                // Art URLs carry a version, so new images show without a reload.
                set(queryKeys.command('games.catalog'), catalog);
                invalidate(queryKeys.all('games.detect'));
            }),
            on('mods.changed', ({ gameId }) => {
                invalidate(queryKeys.command('mods.list', { gameId }));
                invalidate(queryKeys.command('mods.checkUpdates', { gameId }));
                invalidate(queryKeys.all('mods.verify'));
                invalidate(queryKeys.all('mods.cacheList'));
                invalidate(queryKeys.all('servers.list'));
            }),
            on('jobs.updated', (job) => {
                const key = queryKeys.command('jobs.list');
                const previous = queryClient.getQueryData<Job[]>(key);
                const before = previous?.find((j) => j.id === job.id);
                const next = previous ? (before ? previous.map((j) => (j.id === job.id ? job : j)) : [...previous, job]) : [job];
                set(key, next);
                if (FINISHED.has(job.state) && (!before || !FINISHED.has(before.state))) {
                    if (job.state === 'done') toast.success(translate(locale(), 'activity.toastDone', { title: job.title }), { id: `job-${job.id}` });
                    else if (job.state === 'failed')
                        toast.error(translate(locale(), 'activity.toastFailed', { title: job.title }), {
                            id: `job-${job.id}`,
                            description: job.error?.message,
                            action: { label: translate(locale(), 'activity.open'), onClick: () => useUiStore.getState().setActivityOpen(true) },
                        });
                }
            }),
            on('jobs.removed', ({ jobId }) => {
                const key = queryKeys.command('jobs.list');
                const previous = queryClient.getQueryData<Job[]>(key);
                if (previous) set(key, previous.filter((j) => j.id !== jobId));
            }),
            on('nexus.changed', (state) => {
                set(queryKeys.command('nexus.state'), state);
                invalidate(queryKeys.all('nexus.feed'));
            }),
            on('nxm.received', (request) => useNxmStore.getState().add([request])),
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
