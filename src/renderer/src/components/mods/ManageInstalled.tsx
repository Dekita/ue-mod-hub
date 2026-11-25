import { useId } from 'react';
import type { InstalledMod } from '@shared/types';
import { BlockButton, Facts, Switch, confirm, toast } from '@/components/ui';
import { openExternal } from '@/components/safe';
import { useCommandMutation, useUiStore } from '@/data';
import { formatRelative } from '@/lib/format';
import { useI18n } from '@/i18n';
import { nexusModUrl } from './nexus';
import { revealTargetFor, targetLabel } from './targets';

/** The on/off switch logic for one installed mod (asks first when it could not be turned back on). */
export function useToggleInstalled(gameId: string, mod: InstalledMod) {
    const { t } = useI18n();
    const setEnabled = useCommandMutation('mods.setEnabled');
    const checked = setEnabled.isPending && setEnabled.variables ? setEnabled.variables.enabled : mod.enabled;
    /** Off, and can't come back on: the archive is gone from the cache. */
    const cantEnable = !mod.enabled && !mod.archiveAvailable;
    const toggle = async (next: boolean) => {
        if (!next && !mod.archiveAvailable) {
            const ok = await confirm({
                title: t('mods.row.disableTitle', { name: mod.name }),
                description: t('mods.row.disableBody'),
                confirmLabel: t('mods.row.disableConfirm'),
                tone: 'danger',
            });
            if (!ok) return;
        }
        setEnabled.mutate({ gameId, modKey: mod.key, enabled: next });
    };
    return { checked, cantEnable, pending: setEnabled.isPending, toggle };
}

/** The chunky switch on an installed mod's flag strip / manage section. */
export function InstalledSwitch({ gameId, mod, disabled }: { gameId: string; mod: InstalledMod; disabled?: boolean }) {
    const { t } = useI18n();
    const { checked, cantEnable, pending, toggle } = useToggleInstalled(gameId, mod);
    return (
        <Switch
            size="sm"
            checked={checked}
            onCheckedChange={(next) => void toggle(next)}
            disabled={disabled || pending || cantEnable}
            aria-label={t('mods.row.toggle', { name: mod.name })}
        />
    );
}

export interface ManageInstalledProps {
    gameId: string;
    nexusSlug: string | null;
    mod: InstalledMod;
    /** Shown when a Nexus mod lost its archive: e.g. jump to the Files tab. */
    onReinstall?: () => void;
    onUninstalled?: () => void;
}

/**
 * "Manage" section of the details modals: what is installed where, and block buttons for switch
 * on/off, verify, repair, show in folder, open on Nexus and uninstall.
 */
export function ManageInstalled({ gameId, nexusSlug, mod, onReinstall, onUninstalled }: ManageInstalledProps) {
    const { t, locale } = useI18n();
    const titleId = useId();
    const { checked, cantEnable, pending, toggle } = useToggleInstalled(gameId, mod);
    const uninstall = useCommandMutation('mods.uninstall', {
        successToast: t('mods.row.uninstalled', { name: mod.name }),
        onSuccess: () => onUninstalled?.(),
    });
    const repair = useCommandMutation('mods.repair', {
        onSuccess: () =>
            toast.info(t('mods.row.repairStarted', { name: mod.name }), { action: { label: t('activity.open'), onClick: () => useUiStore.getState().setActivityOpen(true) } }),
    });
    const verify = useCommandMutation('mods.verify', {
        onSuccess: (reports) => {
            const report = reports.find((r) => r.modKey === mod.key);
            if (!report || report.ok) toast.success(t('mods.row.verifyOk', { name: mod.name }));
            else
                toast.warning(t('mods.row.verifyBad', { name: mod.name }), {
                    description: [...report.missing, ...report.modified].slice(0, 3).join('\n'),
                    action: mod.archiveAvailable ? { label: t('mods.row.repair'), onClick: () => repair.mutate({ gameId, modKey: mod.key }) } : undefined,
                });
        },
    });
    const reveal = useCommandMutation('app.reveal');
    const modUrl = mod.nexus && nexusSlug ? nexusModUrl(nexusSlug, mod.nexus.modId) : null;

    const onUninstall = async () => {
        const ok = await confirm({
            title: t('mods.row.uninstallTitle', { name: mod.name }),
            description: t('mods.row.uninstallBody'),
            confirmLabel: t('mods.row.uninstall'),
            tone: 'danger',
        });
        if (ok) uninstall.mutate({ gameId, modKey: mod.key });
    };

    return (
        <section aria-labelledby={titleId} className="flex flex-col gap-3.5">
            <div className="flex items-center gap-4">
                <div className="min-w-0 flex-1">
                    <h3 id={titleId} className="umh-h3 text-heading">
                        {t('mods.manage.title')}
                    </h3>
                    <Facts
                        parts={[
                            mod.version ? { em: t('mods.manage.version', { version: mod.version }) } : null,
                            targetLabel(t, mod.target),
                            t('mods.row.files', { count: mod.fileCount }),
                            t('mods.row.installedAt', { time: formatRelative(mod.installedAt, locale) }),
                        ]}
                    />
                </div>
                <label className="flex shrink-0 cursor-pointer items-center gap-3 font-bold text-heading">
                    {checked ? t('mods.manage.on') : t('mods.manage.off')}
                    <Switch
                        checked={checked}
                        onCheckedChange={(next) => void toggle(next)}
                        disabled={pending || cantEnable || uninstall.isPending}
                        aria-label={t('mods.row.toggle', { name: mod.name })}
                    />
                </label>
            </div>
            {!mod.archiveAvailable ? <p className="text-sm text-warning-ink">{t('mods.row.archiveMissingHint')}</p> : null}
            <div className="grid grid-cols-3 gap-3 max-[760px]:grid-cols-2">
                <BlockButton size="md" title={t('mods.manage.verify')} subtitle={t('mods.manage.verifySub')} loading={verify.isPending} onClick={() => verify.mutate({ gameId, modKey: mod.key })} />
                {mod.archiveAvailable || !onReinstall ? (
                    <BlockButton
                        size="md"
                        title={t('mods.manage.repair')}
                        subtitle={t('mods.manage.repairSub')}
                        loading={repair.isPending}
                        disabled={!mod.archiveAvailable}
                        onClick={() => repair.mutate({ gameId, modKey: mod.key })}
                    />
                ) : (
                    <BlockButton size="md" title={t('mods.manage.reinstall')} subtitle={t('mods.manage.reinstallSub')} onClick={onReinstall} />
                )}
                <BlockButton size="md" title={t('mods.manage.reveal')} subtitle={t('mods.manage.revealSub')} onClick={() => reveal.mutate({ target: revealTargetFor(gameId, mod.target) })} />
                {modUrl ? <BlockButton size="md" title={t('mods.manage.openNexus')} subtitle={t('mods.manage.openNexusSub')} onClick={() => void openExternal(modUrl)} /> : null}
                <BlockButton size="md" variant="danger" title={t('mods.manage.uninstall')} subtitle={t('mods.manage.uninstallSub')} loading={uninstall.isPending} onClick={() => void onUninstall()} />
            </div>
        </section>
    );
}
