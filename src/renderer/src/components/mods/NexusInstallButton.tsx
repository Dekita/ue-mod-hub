import type { ReactNode } from 'react';
import { BlockButton } from '@/components/ui';
import type { BlockSize, BlockVariant } from '@/components/ui';
import { openExternal } from '@/components/safe';
import { isApiError } from '@/lib/api';
import { formatPercent } from '@/lib/format';
import { useI18n } from '@/i18n';
import { canInstallDirectly } from './install-context';
import type { InstallContext } from './install-context';
import { isJobActive, useInstallNexus, useTrackedJob } from './install-tracker';
import { nexusFileUrl } from './nexus';

export interface NexusFileInstall {
    /** busy: a job runs · direct: installs from the app · browser: "Mod manager download" on nexusmods.com · none: no way. */
    mode: 'busy' | 'direct' | 'browser' | 'none';
    /** "Installing 42%" / "Queued…" while busy. */
    busyLabel: string;
    /** This exact file is the installed one. */
    isInstalledFile: boolean;
    /** Another file of the mod is installed (so this is an update/switch). */
    isOtherFileInstalled: boolean;
    /** A direct download was refused for needing Premium. */
    premiumFailed: boolean;
    run: () => void;
}

/**
 * How one Nexus file can be installed right now, and the action that does it. Free accounts (or a
 * NEXUS_PREMIUM_REQUIRED failure) get "Mod manager download", which opens the file on nexusmods.com.
 */
export function useNexusFileInstall(ctx: InstallContext, modId: number, fileId: number | null): NexusFileInstall {
    const { t, locale } = useI18n();
    const { game } = ctx;
    const job = useTrackedJob(game.id, modId, fileId ?? -1);
    const install = useInstallNexus();
    const installed = ctx.installed.get(modId);
    const isInstalledFile = fileId !== null && installed?.nexus?.fileId === fileId;
    const premiumFailed =
        (job?.state === 'failed' && job.error?.code === 'NEXUS_PREMIUM_REQUIRED') ||
        (isApiError(install.error) && install.error.code === 'NEXUS_PREMIUM_REQUIRED');
    const url = game.nexusSlug && fileId !== null ? nexusFileUrl(game.nexusSlug, modId, fileId) : null;
    const busy = isJobActive(job) || install.isPending;
    const busyLabel =
        job?.state === 'queued'
            ? t('mods.install.queued')
            : job?.progress !== null && job?.progress !== undefined
              ? t('mods.install.progress', { percent: formatPercent(job.progress, locale) })
              : t('mods.install.installing');
    const direct = fileId !== null && canInstallDirectly(ctx, modId, fileId) && !premiumFailed;
    const mode = busy ? 'busy' : fileId === null ? 'none' : direct ? 'direct' : url ? 'browser' : 'none';
    return {
        mode,
        busyLabel,
        isInstalledFile,
        isOtherFileInstalled: Boolean(installed) && !isInstalledFile,
        premiumFailed,
        run: () => {
            if (fileId === null) return;
            if (mode === 'direct') install.mutate({ gameId: game.id, modId, fileId });
            else if (mode === 'browser' && url) void openExternal(url);
        },
    };
}

export interface NexusInstallButtonProps {
    ctx: InstallContext;
    modId: number;
    fileId: number;
    size?: BlockSize;
    variant?: BlockVariant;
    /** Second line for the direct-install state. */
    subtitle?: ReactNode;
    className?: string;
}

/** Install / update / reinstall one Nexus file as a block button (or "Mod Manager Download" on free accounts). */
export function NexusInstallButton({ ctx, modId, fileId, size = 'xs', variant = 'default', subtitle, className }: NexusInstallButtonProps) {
    const { t } = useI18n();
    const state = useNexusFileInstall(ctx, modId, fileId);
    if (state.mode === 'none') return null;
    if (state.mode === 'busy') return <BlockButton size={size} variant={variant} loading title={<span className="tabular">{state.busyLabel}</span>} className={className} />;
    if (state.mode === 'browser') {
        return (
            <BlockButton
                size={size}
                variant={state.isInstalledFile ? 'default' : variant}
                title={t('mods.install.mmDownload')}
                subtitle={size === 'xs' ? undefined : state.premiumFailed ? t('mods.install.premiumFailedSub') : t('mods.install.mmDownloadSub')}
                className={className}
                onClick={state.run}
            />
        );
    }
    const label = state.isInstalledFile ? t('mods.install.reinstall') : state.isOtherFileInstalled ? t('mods.install.update') : t('mods.install.install');
    return <BlockButton size={size} variant={state.isInstalledFile ? 'default' : variant} title={label} subtitle={size === 'xs' ? undefined : subtitle} className={className} onClick={state.run} />;
}
