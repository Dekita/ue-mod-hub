import { useMemo, useState } from 'react';
import type { InstalledMod, ManagedGame, ModUpdate, VerifyReport } from '@shared/types';
import { BlockButton, Dialog, Facts, Spinner, confirm, toast } from '@/components/ui';
import { PlainText, openExternal } from '@/components/safe';
import { canInstallDirectly } from '@/components/mods/install-context';
import type { InstallContext } from '@/components/mods/install-context';
import { isJobActive, useInstallNexus, useTrackedJob } from '@/components/mods/install-tracker';
import { nexusFileUrl } from '@/components/mods/nexus';
import { useCommandMutation, useUiStore } from '@/data';
import { cn } from '@/lib/cn';
import { formatPercent } from '@/lib/format';
import { useI18n } from '@/i18n';

/** One finished (or running) check: update check or file verification. */
export interface CheckResult<T> {
    /** False when this check was not run (e.g. no Nexus mods / no API key for updates). */
    ran: boolean;
    loading: boolean;
    error: Error | null;
    data: T | undefined;
}

export interface CheckModsDialogProps {
    game: ManagedGame;
    ctx: InstallContext;
    mods: readonly InstalledMod[];
    /** Updates that still apply, keyed by mod key. */
    updateMap: ReadonlyMap<string, ModUpdate>;
    updates: CheckResult<ModUpdate[]> & { skipped: 'noNexus' | 'noKey' | null };
    verify: CheckResult<VerifyReport[]>;
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onCheckAgain: () => void;
}

type Row = { mod: InstalledMod; update: ModUpdate | undefined; issue: VerifyReport | undefined; rank: number };

/**
 * "Check Installed Mods": one table with every installed mod's version and status after an update
 * check and a file verification, per-row Update / Repair blocks, and Update All.
 */
export function CheckModsDialog({ game, ctx, mods, updateMap, updates, verify, open, onOpenChange, onCheckAgain }: CheckModsDialogProps) {
    const { t } = useI18n();
    const install = useInstallNexus({ quiet: true });
    const [updating, setUpdating] = useState(false);
    const repair = useCommandMutation('mods.repair');

    const issues = useMemo(() => new Map((verify.data ?? []).filter((r) => !r.ok).map((r) => [r.modKey, r])), [verify.data]);
    const rows = useMemo<Row[]>(
        () =>
            mods
                .map((mod) => {
                    const update = updateMap.get(mod.key);
                    const issue = issues.get(mod.key);
                    const rank = issue || !mod.archiveAvailable ? 0 : update ? 1 : 2;
                    return { mod, update, issue, rank };
                })
                .sort((a, b) => a.rank - b.rank || a.mod.name.localeCompare(b.mod.name, undefined, { sensitivity: 'base', numeric: true })),
        [mods, updateMap, issues],
    );

    const loading = updates.loading || verify.loading;
    const direct = [...updateMap.values()].filter((u) => canInstallDirectly(ctx, u.modId, u.latestFileId));
    const repairable = [...issues.values()].filter((r) => mods.find((m) => m.key === r.modKey)?.archiveAvailable);

    const onUpdateAll = async () => {
        const ok = await confirm({
            title: t('mods.installed.updateAllTitle', { count: direct.length }),
            description: t('mods.installed.updateAllBody'),
            body: (
                <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto text-sm">
                    {direct.map((u) => (
                        <li key={u.modKey} className="flex gap-2">
                            <PlainText text={u.name} className="min-w-0 flex-1 truncate" />
                            <span className="shrink-0 text-muted tabular">
                                v{u.installedVersion} → v{u.latestVersion}
                            </span>
                        </li>
                    ))}
                </ul>
            ),
            confirmLabel: t('mods.installed.updateAll', { count: direct.length }),
        });
        if (!ok) return;
        setUpdating(true);
        try {
            for (const u of direct) await install.mutateAsync({ gameId: game.id, modId: u.modId, fileId: u.latestFileId }).catch(() => undefined);
            toast.info(t('mods.install.started'), { action: { label: t('activity.open'), onClick: () => useUiStore.getState().setActivityOpen(true) } });
        } finally {
            setUpdating(false);
        }
    };

    const onRepairAll = () => {
        for (const r of repairable) repair.mutate({ gameId: game.id, modKey: r.modKey });
        toast.info(t('mods.row.repairStarted', { name: repairable.length === 1 ? (repairable[0]?.name ?? '') : `${repairable.length}` }), {
            action: { label: t('activity.open'), onClick: () => useUiStore.getState().setActivityOpen(true) },
        });
    };

    const updateCount = updateMap.size;
    const problemCount = rows.filter((r) => r.rank === 0).length;

    return (
        <Dialog
            open={open}
            onOpenChange={onOpenChange}
            size="lg"
            className="h-[min(780px,100%)]"
            title={t('mods.check.title')}
            description={
                loading ? (
                    <span className="flex items-center gap-2">
                        <Spinner size="sm" />
                        {t('mods.check.checking', { count: mods.length })}
                    </span>
                ) : (
                    <Facts
                        parts={[
                            <>
                                <em>{mods.length}</em> {t('mods.check.checked', { count: mods.length })}
                            </>,
                            updates.ran && !updates.error ? (updateCount ? { em: t('mods.check.updates', { count: updateCount }) } : t('mods.check.noUpdates')) : null,
                            verify.ran && !verify.error ? (problemCount ? { em: t('mods.check.problems', { count: problemCount }) } : t('mods.check.filesOk')) : null,
                        ]}
                    />
                )
            }
            bodyClassName="px-0 py-0"
            footer={
                <>
                    {updateCount > 0 && direct.length < updateCount ? <p className="mr-auto max-w-[46%] pl-3 text-sm text-muted">{t('mods.installed.updateAllPremium')}</p> : null}
                    <BlockButton size="sm" className="min-w-[150px]" title={t('mods.check.again')} subtitle={t('mods.check.againSub')} loading={loading} onClick={onCheckAgain} />
                    {repairable.length > 1 ? <BlockButton size="sm" className="min-w-[150px]" title={t('mods.verify.repairAll')} subtitle={t('mods.check.repairAllSub', { count: repairable.length })} onClick={onRepairAll} /> : null}
                    <BlockButton
                        size="sm"
                        variant="accent"
                        className="min-w-[190px]"
                        title={t('mods.check.updateAll')}
                        subtitle={direct.length ? t('mods.check.updateAllSub', { count: direct.length }) : t('mods.check.updateAllNone')}
                        loading={updating}
                        disabled={direct.length === 0 || loading}
                        onClick={() => void onUpdateAll()}
                    />
                </>
            }
        >
            <div className="flex flex-col">
                {updates.skipped || updates.error || verify.error ? (
                    <div className="flex flex-col gap-1 border-b-3 border-edge px-[22px] py-3 text-sm">
                        {updates.skipped ? <p className="text-muted">{updates.skipped === 'noKey' ? t('mods.install.noKey') : t('mods.installed.noNexusUpdates')}</p> : null}
                        {updates.error ? (
                            <p className="text-danger-ink">
                                {t('mods.check.updatesFailed')} <PlainText text={updates.error.message} />
                            </p>
                        ) : null}
                        {verify.error ? (
                            <p className="text-danger-ink">
                                {t('mods.check.verifyFailed')} <PlainText text={verify.error.message} />
                            </p>
                        ) : null}
                    </div>
                ) : null}
                <table className="w-full table-fixed border-collapse text-left">
                    <colgroup>
                        <col />
                        <col className="w-[110px]" />
                        <col className="w-[230px] max-[900px]:w-[180px]" />
                        <col className="w-[120px]" />
                    </colgroup>
                    <thead className="sticky top-0 z-10 bg-panel">
                        <tr className="border-b-3 border-edge font-bold text-heading">
                            <th className="py-2.5 pr-3 pl-[22px]">{t('mods.check.columns.name')}</th>
                            <th className="py-2.5 pr-3">{t('mods.check.columns.version')}</th>
                            <th className="py-2.5 pr-3">{t('mods.check.columns.status')}</th>
                            <th className="py-2.5 pr-[22px]">
                                <span className="sr-only">{t('mods.check.columns.action')}</span>
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((row) => (
                            <CheckRow key={row.mod.key} game={game} ctx={ctx} row={row} verifying={verify.loading} checkingUpdates={updates.loading} repair={repair} />
                        ))}
                    </tbody>
                </table>
            </div>
        </Dialog>
    );
}

function CheckRow({
    game,
    ctx,
    row,
    verifying,
    checkingUpdates,
    repair,
}: {
    game: ManagedGame;
    ctx: InstallContext;
    row: Row;
    verifying: boolean;
    checkingUpdates: boolean;
    repair: ReturnType<typeof useCommandMutation<'mods.repair'>>;
}) {
    const { t } = useI18n();
    const { mod, update, issue } = row;
    const status: { text: string; tone: string }[] = [];
    if (issue?.missing.length) status.push({ text: t('mods.row.filesMissing', { count: issue.missing.length }), tone: 'text-danger-ink' });
    if (issue?.modified.length) status.push({ text: t('mods.row.filesModified', { count: issue.modified.length }), tone: 'text-warning-ink' });
    if (!mod.archiveAvailable) status.push({ text: t('mods.row.archiveMissing'), tone: 'text-warning-ink' });
    if (update) status.push({ text: t('mods.check.updateTo', { version: update.latestVersion }), tone: 'text-acc-text' });
    if (status.length === 0) {
        if (verifying || (checkingUpdates && mod.nexus)) status.push({ text: t('mods.check.checkingRow'), tone: 'text-muted' });
        else status.push({ text: mod.nexus ? t('mods.check.upToDate') : t('mods.check.filesOkRow'), tone: 'text-success-ink' });
    }
    const repairing = repair.isPending && repair.variables?.modKey === mod.key;
    return (
        <tr className="even:bg-card [contain-intrinsic-size:auto_48px] [content-visibility:auto]">
            <td className="py-2 pr-3 pl-[22px]">
                <PlainText text={mod.name} className={cn('block truncate font-semibold', mod.enabled ? 'text-heading' : 'text-muted')} />
                {issue ? (
                    <PlainText text={[...issue.missing, ...issue.modified].slice(0, 2).join(' · ')} className="selectable block truncate font-mono text-xs text-muted" />
                ) : null}
            </td>
            <td className="truncate py-2 pr-3 text-muted tabular">{mod.version ? `v${mod.version}` : '—'}</td>
            <td className="py-2 pr-3 text-sm font-bold">
                {status.map((s, i) => (
                    <span key={i} className={cn('block truncate', s.tone)}>
                        {s.text}
                    </span>
                ))}
            </td>
            <td className="py-2 pr-[22px] text-right">
                {update && game.nexusSlug ? (
                    <RowUpdateButton gameId={game.id} nexusSlug={game.nexusSlug} update={update} direct={canInstallDirectly(ctx, update.modId, update.latestFileId)} />
                ) : issue && mod.archiveAvailable ? (
                    <BlockButton
                        size="xs"
                        title={t('mods.verify.repair')}
                        loading={repairing}
                        onClick={() =>
                            repair.mutate(
                                { gameId: game.id, modKey: mod.key },
                                {
                                    onSuccess: () =>
                                        toast.info(t('mods.row.repairStarted', { name: mod.name }), {
                                            action: { label: t('activity.open'), onClick: () => useUiStore.getState().setActivityOpen(true) },
                                        }),
                                },
                            )
                        }
                    />
                ) : issue ? (
                    <span className="text-xs text-muted">{t('mods.verify.cantRepair')}</span>
                ) : null}
            </td>
        </tr>
    );
}

/** Update one mod: in the app (Premium / cached) or via "Mod manager download" on nexusmods.com. */
function RowUpdateButton({ gameId, nexusSlug, update, direct }: { gameId: string; nexusSlug: string; update: ModUpdate; direct: boolean }) {
    const { t, locale } = useI18n();
    const job = useTrackedJob(gameId, update.modId, update.latestFileId);
    const install = useInstallNexus();
    const premiumFailed = job?.state === 'failed' && job.error?.code === 'NEXUS_PREMIUM_REQUIRED';
    if (isJobActive(job) || install.isPending) {
        return <BlockButton size="xs" loading title={<span className="tabular">{job?.progress ? formatPercent(job.progress, locale) : t('mods.install.installing')}</span>} />;
    }
    if (!direct || premiumFailed) {
        const url = nexusFileUrl(nexusSlug, update.modId, update.latestFileId);
        if (!url) return null;
        return <BlockButton size="xs" title={t('mods.check.updateOnNexus')} aria-label={`${t('mods.row.updateTo', { version: update.latestVersion })} · ${t('mods.install.mmDownload')}`} onClick={() => void openExternal(url)} />;
    }
    return (
        <BlockButton
            size="xs"
            variant="primary"
            title={t('mods.row.update')}
            aria-label={t('mods.row.updateTo', { version: update.latestVersion })}
            onClick={() => install.mutate({ gameId, modId: update.modId, fileId: update.latestFileId })}
        />
    );
}
