/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/mods/useCheckAllActions.tsx
*
* Update All and Repair All of the Check for Updates dialog: what they would act on, and doing it
* (loaders first, one at a time; then the mods).
*
*/
import { useState } from 'react';
import { useMutationState, useQueryClient } from '@tanstack/react-query';
import type { InstalledMod, Job, LoaderUpdateInfo, ManagedGame, ModUpdate, VerifyReport } from '@shared/types';
import { confirm, toast } from '@/components/ui';
import { PlainText } from '@/components/safe';
import { canInstallDirectly } from '@/components/mods/install-context';
import type { InstallContext } from '@/components/mods/install-context';
import { useInstallNexus } from '@/components/mods/NexusInstallButton';
import { installKey, invokeCommand, isJobActive, jobFinished, jobInstallsNexusFile, jobLoaderKind, jobModKey, queryKeys, useCommandMutation, useGameJobs, useStartingInstalls } from '@/data';
import { errorMessage } from '@/lib/api';
import { toastJobStarted } from '@/components/shell/activity-toast';
import { useI18n } from '@/i18n';
import { bareVersion } from './CheckModsRows';

interface CheckAllInput {
    game: ManagedGame;
    ctx: InstallContext;
    mods: readonly InstalledMod[];
    updateMap: ReadonlyMap<string, ModUpdate>;
    loaders: LoaderUpdateInfo[] | undefined;
    issues: ReadonlyMap<string, VerifyReport>;
}

export function useCheckAllActions({ game, ctx, mods, updateMap, loaders, issues }: CheckAllInput) {
    const { t } = useI18n();
    const queryClient = useQueryClient();
    const install = useInstallNexus({ quiet: true });
    const [updating, setUpdating] = useState(false);
    const repair = useCommandMutation('mods.repair');
    // Every repair call still running, not just the last one `repair` tracks, and every mod a job
    // is still working on (the call returns as soon as its job has started).
    const jobs = useGameJobs(game.id);
    const repairingKeys = new Set([
        ...useMutationState({
            filters: { mutationKey: ['cmd', 'mods.repair'], status: 'pending' },
            select: (mutation) => (mutation.state.variables as { modKey?: string } | undefined)?.modKey ?? '',
        }),
        ...jobs.flatMap((job) => jobModKey(job, game.id) ?? []),
    ]);

    const direct = [...updateMap.values()].filter((u) => canInstallDirectly(ctx, u.modId, u.latestFileId));
    const loaderUpdates = (loaders ?? []).filter((l) => l.state === 'update');
    // One install per loader: updating the loader itself also installs its parts.
    const directLoaders = [...new Set(loaderUpdates.filter((l) => !l.needsNexusLink).map((l) => l.kind))].map((kind) => {
        const core = loaderUpdates.find((l) => l.kind === kind && l.part === null && !l.needsNexusLink);
        return core ?? loaderUpdates.find((l) => l.kind === kind && !l.needsNexusLink)!;
    });
    const directCount = direct.length + directLoaders.length;
    const repairable = [...issues.values()].filter((r) => mods.find((m) => m.key === r.modKey)?.archiveAvailable);

    const onUpdateAll = async () => {
        const ok = await confirm({
            title: t('mods.installed.updateAllTitle', { count: directCount }),
            description: t('mods.installed.updateAllBody'),
            body: (
                <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto text-sm">
                    {directLoaders.map((l) => (
                        <li key={`${l.kind}:${l.part ?? ''}`} className="flex gap-2">
                            <PlainText text={l.name} className="min-w-0 flex-1 truncate font-semibold" />
                            <span className="shrink-0 text-muted tabular">{t('common.versionChange', { from: bareVersion(l.installedVersion), to: bareVersion(l.latestVersion) })}</span>
                        </li>
                    ))}
                    {direct.map((u) => (
                        <li key={u.modKey} className="flex gap-2">
                            <PlainText text={u.name} className="min-w-0 flex-1 truncate" />
                            <span className="shrink-0 text-muted tabular">
                                {t('common.versionChange', { from: u.installedVersion, to: u.latestVersion })}
                            </span>
                        </li>
                    ))}
                </ul>
            ),
            confirmLabel: t('mods.installed.updateAll', { count: directCount }),
        });
        if (!ok) return;
        setUpdating(true);
        const { begin, end } = useStartingInstalls.getState();
        const runningJobs = () => (queryClient.getQueryData<Job[]>(queryKeys.command('jobs.list')) ?? []).filter((job) => isJobActive(job));
        // The files marked as starting here and not handed to their job yet.
        const held = new Set<string>();
        // Marked now, before the loaders: each file's own Update is busy while they install, so it
        // cannot start the file a second time. A file already being installed (its row's Update,
        // another screen, a collection) is left to that install.
        const mine = direct.filter((u) => {
            const key = installKey(game.id, u.modId, u.latestFileId);
            if (held.has(key)) return true;
            if (runningJobs().some((job) => jobInstallsNexusFile(job, game.id, u.modId, u.latestFileId, true)) || !begin(key)) return false;
            held.add(key);
            return true;
        });
        try {
            // Each failed call already shows its own error toast; only report the ones that started.
            let started = 0;
            // Loaders first, one at a time (a game takes one loader install at a time); mods can need them.
            for (const l of directLoaders) {
                try {
                    // Its row's Update got there first: wait for that install instead of starting another.
                    const running = runningJobs().find((job) => job.gameId === game.id && jobLoaderKind(job) === l.kind);
                    if (running) {
                        await jobFinished(queryClient, running.id);
                        continue;
                    }
                    const ref = await invokeCommand('modloader.install', { gameId: game.id, kind: l.kind, ...(l.part ? { part: l.part } : {}) });
                    started++;
                    await jobFinished(queryClient, ref.jobId);
                } catch (error) {
                    toast.error(errorMessage(error));
                }
            }
            for (const u of mine) {
                const key = installKey(game.id, u.modId, u.latestFileId);
                const ref = await install.mutateAsync({ gameId: game.id, modId: u.modId, fileId: u.latestFileId, replaces: u.modKey }).catch(() => null);
                if (!ref) continue;
                started++;
                // From here the job itself says the file is busy.
                if (held.delete(key)) void jobFinished(queryClient, ref.jobId).then(() => end(key));
            }
            if (started) toastJobStarted(t, t('mods.install.started'));
        } finally {
            for (const key of held) end(key);
            setUpdating(false);
        }
    };

    const onRepairAll = async () => {
        // One call per mod, all at once: each row shows its own pending state (repairingKeys).
        // Each failed call already shows its own error toast; only report the ones that started.
        // A mod whose repair is already running is not started again.
        const idle = repairable.filter((r) => !repairingKeys.has(r.modKey));
        const results = await Promise.allSettled(idle.map((r) => repair.mutateAsync({ gameId: game.id, modKey: r.modKey })));
        const started = idle.filter((_, i) => results[i]?.status === 'fulfilled');
        if (!started.length) return;
        toastJobStarted(t, t('mods.row.repairStarted', { name: started.length === 1 ? (started[0]?.name ?? '') : `${started.length}` }));
    };

    return { repair, repairingKeys, updating, loaderUpdates, directCount, repairable, onUpdateAll, onRepairAll };
}
