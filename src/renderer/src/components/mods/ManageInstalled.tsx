/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/ManageInstalled.tsx
* 
* Provides the on/off switch and management controls for one installed mod.
* 
*/
import { useId, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { InstalledMod } from '@shared/types';
import { BlockButton, Facts, Switch, confirm, toast } from '@/components/ui';
import { stripBidiControls } from '@/components/safe/entities';
import { queryKeys, useCommandMutation, useModJob } from '@/data';
import { formatRelative } from '@/lib/format';
import { useI18n } from '@/i18n';
import { revealTargetFor, targetLabel } from './targets';
import { toastJobStarted } from '@/components/shell/activity-toast';

/** The on/off switch logic for one installed mod. */
function useToggleInstalled(gameId: string, mod: InstalledMod) {
    const queryClient = useQueryClient();
    // The value just chosen, held until the reloaded mod list has it: the call returns before that
    // list does, and showing `mod.enabled` in between would flick the switch back for a moment.
    const [held, setHeld] = useState<boolean | null>(null);
    const setEnabled = useCommandMutation('mods.setEnabled', {
        onSuccess: (_result, asked) =>
            void queryClient
                .invalidateQueries({ queryKey: queryKeys.command('mods.list', { gameId: asked.gameId }) })
                .catch(() => undefined)
                .then(() => setHeld(null)),
        onError: () => setHeld(null),
    });
    const checked = held ?? mod.enabled;
    /** Off, and can't come back on: its files were not kept and the archive is gone from the cache. */
    const cantEnable = !mod.enabled && !mod.archiveAvailable && !mod.parked;
    // Switching off keeps the mod's files (they wait in the app's folder), so it never needs asking.
    const toggle = (next: boolean) => {
        setHeld(next);
        setEnabled.mutate({ gameId, modKey: mod.key, enabled: next });
    };
    return { checked, cantEnable, pending: setEnabled.isPending || held !== null, toggle };
}

/** The chunky switch on an installed mod's flag strip / manage section. */
export function InstalledSwitch({ gameId, mod, disabled }: { gameId: string; mod: InstalledMod; disabled?: boolean }) {
    const { checked, cantEnable, pending, toggle } = useToggleInstalled(gameId, mod);
    return (
        <Switch
            size="sm"
            checked={checked}
            onCheckedChange={(next) => void toggle(next)}
            disabled={disabled || pending || cantEnable}
            // Named for the mod it controls; aria-checked says whether it is on.
            aria-label={stripBidiControls(mod.name)}
        />
    );
}

export interface ManageInstalledProps {
    gameId: string;
    mod: InstalledMod;
    /** Shown when a Nexus mod lost its archive: e.g. jump to the Files tab. */
    onReinstall?: () => void;
    onUninstalled?: () => void;
}

/**
 * "Manage" section of the details modals: what is installed where, and block buttons for switch
 * on/off, verify, repair, show in folder and uninstall ("Open on Nexus" is the dialog footer's).
 */
export function ManageInstalled({ gameId, mod, onReinstall, onUninstalled }: ManageInstalledProps) {
    const { t, locale } = useI18n();
    const titleId = useId();
    const { checked, cantEnable, pending, toggle } = useToggleInstalled(gameId, mod);
    const uninstall = useCommandMutation('mods.uninstall', {
        successToast: t('mods.row.uninstalled', { name: mod.name }),
        onSuccess: () => onUninstalled?.(),
    });
    const repair = useCommandMutation('mods.repair', {
        onSuccess: () =>
            toastJobStarted(t, t('mods.row.repairStarted', { name: mod.name })),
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
    // The repair call returns once its job has started: the job says for how long the mod stays busy.
    const working = useModJob(gameId, mod.key) !== null;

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
                        aria-label={stripBidiControls(mod.name)}
                    />
                </label>
            </div>
            {!mod.archiveAvailable ? <p className="text-sm text-warning-ink">{t(cantEnable ? 'mods.row.archiveMissingOffHint' : 'mods.row.archiveMissingHint')}</p> : null}
            <div className="grid grid-cols-4 gap-3 max-[760px]:grid-cols-2">
                <BlockButton size="md" tooltip={t('tips.mods.verify')} title={t('mods.manage.verify')} subtitle={t('mods.manage.verifySub')} loading={verify.isPending} onClick={() => verify.mutate({ gameId, modKey: mod.key })} />
                {mod.archiveAvailable || !onReinstall ? (
                    <BlockButton
                        size="md"
                        tooltip={t('tips.mods.repair')} title={t('mods.manage.repair')}
                        subtitle={t('mods.manage.repairSub')}
                        loading={repair.isPending || working}
                        disabled={!mod.archiveAvailable}
                        onClick={() => repair.mutate({ gameId, modKey: mod.key })}
                    />
                ) : (
                    <BlockButton size="md" tooltip={t('tips.mods.reinstall')} title={t('mods.manage.reinstall')} subtitle={t('mods.manage.reinstallSub')} onClick={onReinstall} />
                )}
                <BlockButton size="md" tooltip={t('tips.mods.reveal')} title={t('mods.manage.reveal')} subtitle={t('mods.manage.revealSub')} onClick={() => reveal.mutate({ target: revealTargetFor(gameId, mod.target) })} />
                <BlockButton size="md" variant="dangerOutline" tooltip={t('tips.mods.uninstall')} title={t('mods.manage.uninstall')} subtitle={t('mods.manage.uninstallSub')} loading={uninstall.isPending} onClick={() => void onUninstall()} />
            </div>
        </section>
    );
}
