/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/mods/CheckModsRows.tsx
*
* The rows of the Check for Updates table: one per mod loader or part and one per installed mod, each
* with its status and its Update / Repair block, and the notices above the table.
*
*/
import type { InstalledMod, LoaderUpdateInfo, ManagedGame, ModMissingRequirements, ModUpdate, VerifyReport } from '@shared/types';
import { BlockButton } from '@/components/ui';
import { PlainText, openExternal } from '@/components/safe';
import { canInstallDirectly } from '@/components/mods/install-context';
import type { InstallContext } from '@/components/mods/install-context';
import { useInstallNexus } from '@/components/mods/NexusInstallButton';
import { nexusFileUrl } from '@/components/mods/nexus';
import { useQueryClient } from '@tanstack/react-query';
import { installKey, isJobActive, jobFinished, jobLoaderKind, useCommandMutation, useJobs, useNexusFileJob, useStartingInstalls } from '@/data';
import { toastJobStarted } from '@/components/shell/activity-toast';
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

export type Row = { mod: InstalledMod; update: ModUpdate | undefined; issue: VerifyReport | undefined; needs: ModMissingRequirements | undefined; rank: number };

type Updates = CheckResult<ModUpdate[]> & { skipped: 'noNexus' | 'noKey' | null };

/** Why a check did not run or failed, above the table; nothing when all of them ran. */
export function CheckNotices({ updates, verify, loaders, requirements }: { updates: Updates; verify: CheckResult<VerifyReport[]>; loaders: CheckResult<LoaderUpdateInfo[]>; requirements: CheckResult<ModMissingRequirements[]> }) {
    const { t } = useI18n();
    if (!(updates.skipped || updates.error || verify.error || loaders.error || requirements.error)) return null;
    return (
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
            {requirements.error ? (
                <p className="text-danger-ink">
                    {t('mods.check.requirementsFailed')} <PlainText text={requirements.error.message} />
                </p>
            ) : null}
            {loaders.error ? (
                <p className="text-danger-ink">
                    {t('mods.check.loadersFailed')} <PlainText text={loaders.error.message} />
                </p>
            ) : null}
        </div>
    );
}

export function CheckRow({
    game,
    ctx,
    row,
    verifying,
    checkingUpdates,
    repair,
    repairing,
}: {
    game: ManagedGame;
    ctx: InstallContext;
    row: Row;
    verifying: boolean;
    checkingUpdates: boolean;
    repair: ReturnType<typeof useCommandMutation<'mods.repair'>>;
    repairing: boolean;
}) {
    const { t } = useI18n();
    const { mod, update, issue, needs } = row;
    const status: { text: string; tone: string }[] = [];
    if (issue?.missing.length) status.push({ text: t('mods.row.filesMissing', { count: issue.missing.length }), tone: 'text-danger-ink' });
    if (issue?.modified.length) status.push({ text: t('mods.row.filesModified', { count: issue.modified.length }), tone: 'text-warning-ink' });
    if (!mod.archiveAvailable) status.push({ text: t('mods.row.archiveMissing'), tone: 'text-warning-ink' });
    if (needs) status.push({ text: t('mods.requirements.needs', { names: needs.missing.map((r) => r.name).join(', ') }), tone: 'text-warning-ink' });
    if (update) status.push({ text: t('mods.check.updateTo', { version: update.latestVersion }), tone: 'text-acc-text' });
    if (status.length === 0) {
        if (verifying || (checkingUpdates && mod.nexus)) status.push({ text: t('mods.check.checkingRow'), tone: 'text-muted' });
        else status.push({ text: mod.nexus ? t('mods.check.upToDate') : t('mods.check.filesOkRow'), tone: 'text-success-ink' });
    }
    return (
        <tr className="even:bg-card [contain-intrinsic-size:auto_48px] [content-visibility:auto]">
            <td className="py-2 pr-3 pl-[22px]">
                <PlainText text={mod.name} className={cn('block truncate font-semibold', mod.enabled ? 'text-heading' : 'text-muted')} />
                {issue ? (
                    <PlainText text={[...issue.missing, ...issue.modified].slice(0, 2).join(' · ')} className="selectable block truncate font-mono text-xs text-muted" />
                ) : null}
            </td>
            <td className="truncate py-2 pr-3 text-muted tabular">{mod.version ? t('app.version', { version: mod.version }) : t('common.noValue')}</td>
            <td className="py-2 pr-3 text-sm font-bold">
                {status.map((s, i) => (
                    <span key={i} className={cn('block truncate', s.tone)}>
                        {s.text}
                    </span>
                ))}
            </td>
            <td className="py-2 pr-[22px] text-right">
                {update && game.nexusSlug ? (
                    <RowUpdateButton gameId={game.id} nexusSlug={game.nexusSlug} name={mod.name} update={update} direct={canInstallDirectly(ctx, update.modId, update.latestFileId)} />
                ) : issue && mod.archiveAvailable ? (
                    <BlockButton
                        size="xs"
                        title={t('mods.verify.repair')}
                        aria-label={t('mods.check.repairNamed', { name: mod.name })}
                        loading={repairing}
                        onClick={() =>
                            repair.mutate(
                                { gameId: game.id, modKey: mod.key },
                                {
                                    onSuccess: () => toastJobStarted(t, t('mods.row.repairStarted', { name: mod.name })),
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

/** A loader version without its own leading "v" (the label adds one): "v3.0.1" → "3.0.1". */
export const bareVersion = (version: string | null): string => (version ?? '?').replace(/^v(?=\d)/i, '');

/** One mod loader or part: its version, whether a newer release is out, and its Update block. */
export function LoaderRow({ game, info, checking }: { game: ManagedGame; info: LoaderUpdateInfo; checking: boolean }) {
    const { t } = useI18n();
    const jobs = useJobs().data ?? [];
    const install = useCommandMutation('modloader.install');
    const running = install.isPending || jobs.some((j) => isJobActive(j) && j.gameId === game.id && jobLoaderKind(j) === info.kind);
    const status =
        checking && !info.latestVersion
            ? { text: t('mods.check.checkingRow'), tone: 'text-muted' }
            : info.state === 'update'
              ? { text: t('mods.check.loaderUpdateTo', { version: info.latestVersion ?? '' }), tone: 'text-acc-text' }
              : info.state === 'pinned'
                ? { text: t('mods.check.loaderPinned'), tone: 'text-success-ink' }
                : info.state === 'current'
                  ? { text: t('mods.check.upToDate'), tone: 'text-success-ink' }
                  : { text: t('mods.check.loaderUnknown'), tone: 'text-warning-ink' };
    return (
        <tr className="even:bg-card" data-loader-row={info.kind}>
            <td className="py-2 pr-3 pl-[22px]">
                <PlainText text={info.name} className="block truncate font-semibold text-heading" />
                {info.error ? <PlainText text={info.error} className="block truncate text-xs text-muted" /> : null}
            </td>
            <td className="truncate py-2 pr-3 text-muted tabular">{info.installedVersion ?? t('common.noValue')}</td>
            <td className="py-2 pr-3 text-sm font-bold">
                <span className={cn('block truncate', status.tone)}>{status.text}</span>
            </td>
            <td className="py-2 pr-[22px] text-right">
                {info.state !== 'update' ? null : running ? (
                    <BlockButton size="xs" loading title={t('mods.install.installing')} />
                ) : info.needsNexusLink && info.nexusUrl ? (
                    <BlockButton size="xs" title={t('mods.check.updateOnNexus')} aria-label={t('mods.check.updateNamedOnNexus', { name: info.name, version: bareVersion(info.latestVersion) })} onClick={() => void openExternal(info.nexusUrl ?? '')} />
                ) : (
                    <BlockButton
                        size="xs"
                        variant="primary"
                        title={t('mods.row.update')}
                        aria-label={t('mods.check.updateNamed', { name: info.name, version: bareVersion(info.latestVersion) })}
                        onClick={() => install.mutate({ gameId: game.id, kind: info.kind, ...(info.part ? { part: info.part } : {}) })}
                    />
                )}
            </td>
        </tr>
    );
}

/** Update one mod: in the app (Premium / cached) or via "Mod manager download" on nexusmods.com. */
function RowUpdateButton({ gameId, nexusSlug, name, update, direct }: { gameId: string; nexusSlug: string; name: string; update: ModUpdate; direct: boolean }) {
    const { t, locale } = useI18n();
    const job = useNexusFileJob(gameId, update.modId, update.latestFileId);
    const install = useInstallNexus();
    const queryClient = useQueryClient();
    // The same mark every other button of the file reads (and Update All sets), so the file is started once.
    const startKey = installKey(gameId, update.modId, update.latestFileId);
    const starting = useStartingInstalls((s) => Boolean(s.keys[startKey]));
    const onUpdate = async () => {
        const { begin, end } = useStartingInstalls.getState();
        if (!begin(startKey)) return;
        try {
            const ref = await install.mutateAsync({ gameId, modId: update.modId, fileId: update.latestFileId, replaces: update.modKey });
            // From here the job itself says the file is busy.
            void jobFinished(queryClient, ref.jobId).then(() => end(startKey));
        } catch {
            // The failed call already showed its own error.
            end(startKey);
        }
    };
    const premiumFailed = job?.state === 'failed' && job.error?.code === 'NEXUS_PREMIUM_REQUIRED';
    if (isJobActive(job) || install.isPending || starting) {
        // Only a running job's progress: until the new job's first event `job` is the file's last finished one.
        const progress = isJobActive(job) ? job?.progress : null;
        return <BlockButton size="xs" loading title={<span className="tabular">{progress ? formatPercent(progress, locale) : t('mods.install.installing')}</span>} />;
    }
    if (!direct || premiumFailed) {
        const url = nexusFileUrl(nexusSlug, update.modId, update.latestFileId);
        if (!url) return null;
        return <BlockButton size="xs" title={t('mods.check.updateOnNexus')} aria-label={t('mods.check.updateNamedOnNexus', { name, version: update.latestVersion })} onClick={() => void openExternal(url)} />;
    }
    return (
        <BlockButton
            size="xs"
            variant="primary"
            title={t('mods.row.update')}
            aria-label={t('mods.check.updateNamed', { name, version: update.latestVersion })}
            onClick={() => void onUpdate()}
        />
    );
}
