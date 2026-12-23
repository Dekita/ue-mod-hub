/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/mods/CheckModsDialog.tsx
* 
* Shows the Check for Updates dialog: the game's mod loaders (and their parts) and every installed mod,
* with version status and Update / Repair actions, and Update All (loaders first).
* 
*/
import { useMemo } from 'react';
import type { InstalledMod, LoaderUpdateInfo, ManagedGame, ModMissingRequirements, ModUpdate, VerifyReport } from '@shared/types';
import { BlockButton, Dialog, Facts, Spinner } from '@/components/ui';
import type { InstallContext } from '@/components/mods/install-context';
import { useI18n } from '@/i18n';
import { CheckNotices, CheckRow, LoaderRow } from './CheckModsRows';
import type { CheckResult, Row } from './CheckModsRows';
import { checkRank, issuesByKey } from './installed-logic';
import { useCheckAllActions } from './useCheckAllActions';

export type { CheckResult } from './CheckModsRows';

export interface CheckModsDialogProps {
    game: ManagedGame;
    ctx: InstallContext;
    mods: readonly InstalledMod[];
    /** Updates that still apply, keyed by mod key. */
    updateMap: ReadonlyMap<string, ModUpdate>;
    updates: CheckResult<ModUpdate[]> & { skipped: 'noNexus' | 'noKey' | null };
    verify: CheckResult<VerifyReport[]>;
    /** The game's loaders and parts the app installed, against what a reinstall would install now. */
    loaders: CheckResult<LoaderUpdateInfo[]>;
    /** Installed mods whose listed requirements are not installed (from Nexus Mods). */
    requirements: CheckResult<ModMissingRequirements[]>;
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onCheckAgain: () => void;
}

/**
 * "Check Installed Mods": one table with every installed mod's version and status after an update
 * check and a file verification, per-row Update / Repair blocks, and Update All.
 */
export function CheckModsDialog({ game, ctx, mods, updateMap, updates, verify, loaders, requirements, open, onOpenChange, onCheckAgain }: CheckModsDialogProps) {
    const { t } = useI18n();

    const issues = useMemo(() => issuesByKey(verify.data), [verify.data]);
    const rows = useMemo<Row[]>(
        () =>
            mods
                .map((mod) => {
                    const update = updateMap.get(mod.key);
                    const issue = issues.get(mod.key);
                    const needs = requirements.data?.find((r) => r.modKey === mod.key);
                    // Missing requirements need attention, like missing files.
                    return { mod, update, issue, needs, rank: needs ? 0 : checkRank(mod, update, issue) };
                })
                .sort((a, b) => a.rank - b.rank || a.mod.name.localeCompare(b.mod.name, undefined, { sensitivity: 'base', numeric: true })),
        [mods, updateMap, issues, requirements.data],
    );

    const loading = updates.loading || verify.loading || loaders.loading || requirements.loading;
    const { repair, repairingKeys, updating, loaderUpdates, directCount, repairable, onUpdateAll, onRepairAll } = useCheckAllActions({ game, ctx, mods, updateMap, loaders: loaders.data, issues });

    const updateCount = updateMap.size + loaderUpdates.length;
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
                    {updateCount > 0 && directCount < updateMap.size + new Set(loaderUpdates.map((l) => l.kind)).size ? <p className="mr-auto max-w-[46%] pl-3 text-sm text-muted">{t('mods.installed.updateAllPremium')}</p> : null}
                    <BlockButton size="md" title={t('mods.check.again')} subtitle={t('mods.check.againSub')} loading={loading} onClick={onCheckAgain} />
                    {repairable.length > 1 ? <BlockButton size="md" title={t('mods.verify.repairAll')} subtitle={t('mods.check.repairAllSub', { count: repairable.length })} onClick={() => void onRepairAll()} /> : null}
                    <BlockButton
                        size="md"
                        variant="accent"
                        title={t('mods.check.updateAll')}
                        subtitle={directCount ? t('mods.check.updateAllSub', { count: directCount }) : t('mods.check.updateAllNone')}
                        loading={updating}
                        disabled={directCount === 0 || loading}
                        onClick={() => void onUpdateAll()}
                    />
                </>
            }
        >
            <div className="flex flex-col">
                <CheckNotices updates={updates} verify={verify} loaders={loaders} requirements={requirements} />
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
                    {loaders.data?.length ? (
                        <tbody data-loaders>
                            <tr className="border-b-3 border-edge bg-inset">
                                <th colSpan={4} scope="rowgroup" className="py-1.5 pl-[22px] text-left text-sm font-bold text-heading">
                                    {t('mods.check.loaders')}
                                </th>
                            </tr>
                            {loaders.data.map((l) => (
                                <LoaderRow key={`${l.kind}:${l.part ?? ''}`} game={game} info={l} checking={loaders.loading} />
                            ))}
                            <tr className="border-y-3 border-edge bg-inset">
                                <th colSpan={4} scope="rowgroup" className="py-1.5 pl-[22px] text-left text-sm font-bold text-heading">
                                    {t('mods.check.mods')}
                                </th>
                            </tr>
                        </tbody>
                    ) : null}
                    <tbody>
                        {rows.map((row) => (
                            <CheckRow
                                key={row.mod.key}
                                game={game}
                                ctx={ctx}
                                row={row}
                                verifying={verify.loading}
                                checkingUpdates={updates.loading}
                                repair={repair}
                                repairing={repairingKeys.has(row.mod.key)}
                            />
                        ))}
                    </tbody>
                </table>
            </div>
        </Dialog>
    );
}
