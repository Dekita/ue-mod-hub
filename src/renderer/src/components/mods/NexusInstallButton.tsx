import { ArrowUpCircle, Download, ExternalLink as ExternalLinkIcon, RotateCcw } from 'lucide-react';
import { Button, Tooltip } from '@/components/ui';
import type { ButtonSize } from '@/components/ui';
import { openExternal } from '@/components/safe';
import { isApiError } from '@/lib/api';
import { formatPercent } from '@/lib/format';
import { useI18n } from '@/i18n';
import { canInstallDirectly } from './install-context';
import type { InstallContext } from './install-context';
import { isJobActive, useInstallNexus, useTrackedJob } from './install-tracker';
import { nexusFileUrl } from './nexus';

export interface NexusInstallButtonProps {
    ctx: InstallContext;
    modId: number;
    fileId: number;
    size?: ButtonSize;
    /** Emphasise (main file / update). */
    primary?: boolean;
    className?: string;
}

/**
 * Install / update / reinstall one Nexus file. Shows the running job's progress, and for free
 * accounts (or after a NEXUS_PREMIUM_REQUIRED failure) offers "Mod manager download" instead,
 * which opens the file on nexusmods.com.
 */
export function NexusInstallButton({ ctx, modId, fileId, size = 'sm', primary, className }: NexusInstallButtonProps) {
    const { t, locale } = useI18n();
    const { game } = ctx;
    const job = useTrackedJob(game.id, modId, fileId);
    const install = useInstallNexus();
    const installed = ctx.installed.get(modId);
    const isInstalledFile = installed?.nexus?.fileId === fileId;
    const premiumFailed =
        (job?.state === 'failed' && job.error?.code === 'NEXUS_PREMIUM_REQUIRED') ||
        (isApiError(install.error) && install.error.code === 'NEXUS_PREMIUM_REQUIRED');
    const direct = canInstallDirectly(ctx, modId, fileId) && !premiumFailed;
    const url = game.nexusSlug ? nexusFileUrl(game.nexusSlug, modId, fileId) : null;

    if (isJobActive(job) || install.isPending) {
        const label =
            job?.state === 'queued'
                ? t('mods.install.queued')
                : job?.progress !== null && job?.progress !== undefined
                  ? t('mods.install.progress', { percent: formatPercent(job.progress, locale) })
                  : t('mods.install.installing');
        return (
            <Button size={size} loading disabled className={className}>
                <span className="tabular">{label}</span>
            </Button>
        );
    }

    const label = isInstalledFile ? t('mods.install.reinstall') : installed ? t('mods.install.update') : t('mods.install.install');
    const icon = isInstalledFile ? RotateCcw : installed ? ArrowUpCircle : Download;
    const variant = isInstalledFile ? 'ghost' : primary ? 'primary' : 'secondary';

    if (!direct) {
        if (!url) return null;
        return (
            <Tooltip content={premiumFailed ? t('mods.install.premiumFailed') : t('common.opensInBrowser')}>
                <Button size={size} variant={isInstalledFile ? 'ghost' : primary ? 'primary' : 'secondary'} iconRight={ExternalLinkIcon} className={className} onClick={() => void openExternal(url)}>
                    {t('mods.install.mmDownload')}
                </Button>
            </Tooltip>
        );
    }

    return (
        <Button size={size} variant={variant} icon={icon} className={className} onClick={() => install.mutate({ gameId: game.id, modId, fileId })}>
            {label}
        </Button>
    );
}
