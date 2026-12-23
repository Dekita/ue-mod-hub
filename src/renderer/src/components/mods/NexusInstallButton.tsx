/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/NexusInstallButton.tsx
* 
* Provides the Nexus file install hook and button, falling back to the website when direct install is
* impossible.
* 
*/
import type { NexusFile } from '@shared/types';
import { BlockButton } from '@/components/ui';
import type { BlockVariant } from '@/components/ui';
import { openExternal } from '@/components/safe';
import { isApiError } from '@/lib/api';
import { formatPercent } from '@/lib/format';
import { useI18n } from '@/i18n';
import { useQueryClient } from '@tanstack/react-query';
import { commandQueryOptions, installKey, isJobActive, jobFinished, queryKeys, useCommandMutation, useNexusFileJob, useStartingInstalls } from '@/data';
import type { CommandMutationOptions } from '@/data';
import { toastJobStarted } from '@/components/shell/activity-toast';
import { canInstallDirectly, installedFile, isAddOnCategory } from './install-context';
import { confirmMissingRequirements } from './ModRequirements';
import type { InstallContext } from './install-context';
import { nexusFileUrl } from './nexus';

/** `mods.installNexus` that (unless `quiet`) points the user to Activity. */
export function useInstallNexus(options: CommandMutationOptions<'mods.installNexus'> & { quiet?: boolean } = {}) {
    const { t } = useI18n();
    const { onSuccess, quiet, ...rest } = options;
    return useCommandMutation('mods.installNexus', {
        ...rest,
        onSuccess: (ref, args) => {
            if (!quiet)
                toastJobStarted(t, t('mods.install.started'), { id: `install-${ref.jobId}` });
            onSuccess?.(ref, args);
        },
    });
}

export interface NexusFileInstall {
    /** busy: a job runs · direct: installs from the app · browser: "Mod manager download" on nexusmods.com · none: no way. */
    mode: 'busy' | 'direct' | 'browser' | 'none';
    /** "Installing 42%" / "Queued…" while busy. */
    busyLabel: string;
    /** This exact file is the installed one. */
    isInstalledFile: boolean;
    /** Another main file of the mod is installed, which this one would replace (an update or switch). */
    isOtherFileInstalled: boolean;
    /** A direct download was refused for needing Premium. */
    premiumFailed: boolean;
    run: () => void;
    /** Installs this file next to the installed main file instead of replacing it (direct installs). */
    runAlongside: () => void;
}

/**
 * How one Nexus file can be installed right now, and the action that does it. Free accounts (or a
 * NEXUS_PREMIUM_REQUIRED failure) get "Mod manager download", which opens the file on nexusmods.com.
 */
export function useNexusFileInstall(ctx: InstallContext, modId: number, fileId: number | null, category?: NexusFile['category']): NexusFileInstall {
    const { t, locale } = useI18n();
    const { game } = ctx;
    const job = useNexusFileJob(game.id, modId, fileId);
    const install = useInstallNexus();
    const queryClient = useQueryClient();
    const startKey = fileId === null ? null : installKey(game.id, modId, fileId);
    const starting = useStartingInstalls((s) => (startKey ? Boolean(s.keys[startKey]) : false));
    /**
     * Installs after asking when the mod's listed requirements are not all installed. The file
     * counts as starting from the press until its job is in the list (or the install was called
     * off), so a second press in between starts nothing.
     */
    const installChecked = async (alongside: boolean) => {
        if (fileId === null || startKey === null) return;
        const { begin, end } = useStartingInstalls.getState();
        if (!begin(startKey)) return;
        try {
            const requirements = await queryClient.fetchQuery(commandQueryOptions('mods.requirements', { gameId: game.id, modId })).catch(() => null);
            const name = queryClient.getQueryData<{ name?: string }>(queryKeys.command('nexus.mod', { gameId: game.id, modId }))?.name ?? t('common.modNumber', { id: modId });
            if (!(await confirmMissingRequirements(t, name, requirements))) return end(startKey);
            const ref = await install.mutateAsync({ gameId: game.id, modId, fileId, ...(alongside ? { alongside: true } : {}) });
            // From here the job itself says the file is busy.
            void jobFinished(queryClient, ref.jobId).then(() => end(startKey));
        } catch {
            // The failed call already showed its own error.
            end(startKey);
        }
    };
    const main = ctx.installed.get(modId);
    const isInstalledFile = Boolean(installedFile(ctx, modId, fileId));
    const premiumFailed =
        (job?.state === 'failed' && job.error?.code === 'NEXUS_PREMIUM_REQUIRED') ||
        (isApiError(install.error) && install.error.code === 'NEXUS_PREMIUM_REQUIRED');
    const url = game.nexusSlug && fileId !== null ? nexusFileUrl(game.nexusSlug, modId, fileId) : null;
    const busy = isJobActive(job) || install.isPending || starting;
    // Only a running job's progress: a new install has the file's last finished job (at 100%, or
    // where it failed) until its own job's first event.
    const progress = isJobActive(job) ? (job?.progress ?? null) : null;
    const busyLabel = progress !== null ? t('mods.install.progress', { percent: formatPercent(progress, locale) }) : t('mods.install.installing');
    const direct = fileId !== null && canInstallDirectly(ctx, modId, fileId) && !premiumFailed;
    const mode = busy ? 'busy' : fileId === null ? 'none' : direct ? 'direct' : url ? 'browser' : 'none';
    return {
        mode,
        busyLabel,
        isInstalledFile,
        isOtherFileInstalled: Boolean(main) && main?.key === `nexus:${modId}` && !isInstalledFile && !isAddOnCategory(category),
        premiumFailed,
        run: () => {
            if (fileId === null) return;
            if (mode === 'direct') void installChecked(false);
            else if (mode === 'browser' && url) void openExternal(url);
        },
        runAlongside: () => {
            if (fileId !== null && mode === 'direct') void installChecked(true);
        },
    };
}

export interface NexusInstallButtonProps {
    ctx: InstallContext;
    modId: number;
    fileId: number;
    /** The file's category on Nexus: an optional file is added next to the main one, never an update of it. */
    category?: NexusFile['category'];
    variant?: BlockVariant;
    className?: string;
}

/** Install / update / reinstall one Nexus file as a compact (xs) block (or "Mod Manager Download" on free accounts). */
export function NexusInstallButton({ ctx, modId, fileId, category, variant = 'default', className }: NexusInstallButtonProps) {
    const { t } = useI18n();
    const state = useNexusFileInstall(ctx, modId, fileId, category);
    if (state.mode === 'none') return null;
    if (state.mode === 'busy') return <BlockButton size="xs" variant={variant} loading title={<span className="tabular">{state.busyLabel}</span>} className={className} />;
    if (state.mode === 'browser') {
        return (
            <BlockButton
                size="xs"
                variant={state.isInstalledFile ? 'default' : variant}
                tooltip={t('tips.mods.mmDownload')} title={t('mods.install.mmDownload')}
                className={className}
                onClick={state.run}
            />
        );
    }
    const label = state.isInstalledFile ? t('mods.install.reinstall') : state.isOtherFileInstalled ? t('mods.install.update') : t('mods.install.install');
    const main = <BlockButton size="xs" variant={state.isInstalledFile ? 'default' : variant} tooltip={t(state.isOtherFileInstalled ? 'tips.mods.replaceFile' : 'tips.mods.installFile')} title={label} className={className} onClick={state.run} />;
    if (!state.isOtherFileInstalled) return main;
    // Pages that hold separate mods as several main files (outfits, variants) need both installed.
    return (
        <span className="flex flex-col gap-1.5">
            {main}
            <BlockButton size="xs" tooltip={t('tips.mods.addFile')} title={t('mods.install.add')} className={className} onClick={state.runAlongside} />
        </span>
    );
}
