import { memo, useDeferredValue, useMemo, useState } from 'react';
import { create } from 'zustand';
import type { InstalledMod, ManagedGame, ModloaderKind, ModUpdate, VerifyReport } from '@shared/types';
import { BlockButton, EmptyState, ErrorState, Input, Panel, SegTabs, Select, Skeleton, Spinner, confirm } from '@/components/ui';
import type { InstallContext } from '@/components/mods/install-context';
import { isJobActive, useTrackedJob } from '@/components/mods/install-tracker';
import { InstalledSwitch } from '@/components/mods/ManageInstalled';
import { ModCard, ModCardGrid } from '@/components/mods/ModCard';
import type { ModFlag } from '@/components/mods/ModCard';
import { targetLabel } from '@/components/mods/targets';
import { useProgressive } from '@/components/mods/useProgressive';
import { skipToken, useCommandMutation, useCommandQuery } from '@/data';
import { formatPercent, formatRelative } from '@/lib/format';
import { useI18n } from '@/i18n';
import { CheckModsDialog } from './CheckModsDialog';
import { countInstalled, filterInstalled, issuesByKey, matchUpdates } from './installed-logic';
import { loaderShort, missingLoaderFor, missingLoaders as missingLoadersOf } from '@/components/game/modloaders';
import type { InstalledFilter, InstalledSort } from './installed-logic';
import { LocalModDialog } from './LocalModDialog';

const PAGE = 60;

/** Per-game "the user asked for this" flags, so results survive tab switches but never auto-run. */
const useChecks = create<{ updates: Record<string, boolean>; verify: Record<string, boolean>; set: (kind: 'updates' | 'verify', gameId: string, on: boolean) => void }>((set) => ({
    updates: {},
    verify: {},
    set: (kind, gameId, on) => set((s) => ({ [kind]: { ...s[kind], [gameId]: on } })),
}));

export interface InstalledViewProps {
    game: ManagedGame;
    ctx: InstallContext;
    onOpenDetails: (modId: number) => void;
    onInstallFile: () => void;
    onBrowse: () => void;
    picking: boolean;
}

export function InstalledView({ game, ctx, onOpenDetails, onInstallFile, onBrowse, picking }: InstalledViewProps) {
    const { t } = useI18n();
    const mods = useCommandQuery('mods.list', { gameId: game.id });
    const [search, setSearch] = useState('');
    const [filter, setFilter] = useState<InstalledFilter>('all');
    const [sort, setSort] = useState<InstalledSort>('name');
    const [localMod, setLocalMod] = useState<InstalledMod | null>(null);
    const [checkOpen, setCheckOpen] = useState(false);
    const deferredSearch = useDeferredValue(search);

    const updatesOn = useChecks((s) => s.updates[game.id] ?? false);
    const verifyOn = useChecks((s) => s.verify[game.id] ?? false);
    const setCheck = useChecks((s) => s.set);
    const updates = useCommandQuery('mods.checkUpdates', updatesOn ? { gameId: game.id } : skipToken, { retry: false });
    const verify = useCommandQuery('mods.verify', verifyOn ? { gameId: game.id } : skipToken, { retry: false });

    const list = useMemo(() => mods.data ?? [], [mods.data]);
    const updateMap = useMemo(() => matchUpdates(list, updates.data), [list, updates.data]);
    const issues = useMemo(() => issuesByKey(verify.data), [verify.data]);
    const { modloaders } = game;
    const missingLoaders = useMemo(() => missingLoadersOf({ modloaders }), [modloaders]);
    const logicCtx = useMemo(() => ({ updates: updateMap, issues, missingLoaders }), [updateMap, issues, missingLoaders]);
    const visible = useMemo(() => filterInstalled(list, { search: deferredSearch, filter, sort }, logicCtx), [list, deferredSearch, filter, sort, logicCtx]);
    const counts = useMemo(() => countInstalled(list, logicCtx), [list, logicCtx]);
    const { limit, sentinelRef } = useProgressive(visible.length, PAGE, `${deferredSearch}|${filter}|${sort}`);

    const reveal = useCommandMutation('app.reveal');
    const setAll = useCommandMutation('mods.setAllEnabled', {
        successToast: (_r, args) => (args.enabled ? t('mods.installed.enabledAll') : t('mods.installed.disabledAll')),
    });
    const onDisableAll = async () => {
        const stuck = list.filter((m) => m.enabled && !m.archiveAvailable).length;
        if (stuck > 0) {
            const ok = await confirm({
                title: t('mods.installed.disableAllTitle'),
                description: t('mods.installed.disableAllBody', { count: stuck }),
                confirmLabel: t('mods.installed.disableAll'),
                tone: 'danger',
            });
            if (!ok) return;
        }
        setAll.mutate({ gameId: game.id, enabled: false });
    };

    const nexusCount = list.filter((m) => m.nexus).length;
    const canCheckUpdates = nexusCount > 0 && ctx.hasKey;
    const hasFilters = search.trim() !== '' || filter !== 'all';

    /** "Check Mods": an update check (when possible) plus a file verification, then the results table. */
    const runCheck = () => {
        if (canCheckUpdates) {
            if (updatesOn) void updates.refetch();
            else setCheck('updates', game.id, true);
        }
        if (verifyOn) void verify.refetch();
        else setCheck('verify', game.id, true);
        setCheckOpen(true);
    };

    if (mods.isLoading) {
        return (
            <div className="flex flex-col gap-4" aria-busy>
                <Skeleton className="h-[62px] rounded-lg" />
                <Skeleton className="h-11 rounded-lg" />
                <ModCardGrid>
                    {Array.from({ length: 8 }, (_, i) => (
                        <Skeleton key={i} className="h-[290px] rounded-[10px]" />
                    ))}
                </ModCardGrid>
            </div>
        );
    }
    if (mods.isError) {
        return (
            <Panel>
                <ErrorState error={mods.error} onRetry={() => void mods.refetch()} retrying={mods.isFetching} />
            </Panel>
        );
    }

    if (list.length === 0) {
        return (
            <Panel>
                <EmptyState
                    title={t('mods.installed.empty')}
                    description={t('mods.installed.emptyHint')}
                    action={
                        <>
                            {game.nexusSlug ? <BlockButton variant="primary" size="sm" className="min-w-[220px]" title={t('mods.installed.browse')} subtitle={t('mods.installed.browseSub')} onClick={onBrowse} /> : null}
                            <BlockButton size="sm" className="min-w-[220px]" title={t('mods.page.addFromZip')} subtitle={t('mods.page.addFromZipSub')} onClick={onInstallFile} loading={picking} />
                        </>
                    }
                />
            </Panel>
        );
    }

    const filterItems = (['all', 'enabled', 'disabled', 'updates', 'problems'] as const).map((value) => ({
        value,
        label: `${t(`mods.installed.filters.${value}`)} · ${counts[value]}`,
        disabled: value === 'updates' && !updatesOn,
    }));

    return (
        <div className="flex flex-col gap-4">
            <div className="grid grid-cols-4 gap-[22px] max-[1100px]:gap-3.5">
                <BlockButton
                    size="sm"
                    title={t('mods.installed.checkMods')}
                    subtitle={t('mods.installed.checkModsSub')}
                    loading={updates.isFetching || verify.isFetching}
                    onClick={runCheck}
                />
                <BlockButton
                    size="sm"
                    title={t('mods.installed.enableAll')}
                    subtitle={counts.disabled ? t('mods.installed.enableAllSub', { count: counts.disabled }) : t('mods.installed.allOnSub')}
                    disabled={counts.disabled === 0}
                    loading={setAll.isPending && setAll.variables?.enabled === true}
                    onClick={() => setAll.mutate({ gameId: game.id, enabled: true })}
                />
                <BlockButton
                    size="sm"
                    title={t('mods.installed.disableAll')}
                    subtitle={counts.enabled ? t('mods.installed.disableAllSub', { count: counts.enabled }) : t('mods.installed.allOffSub')}
                    disabled={counts.enabled === 0}
                    loading={setAll.isPending && setAll.variables?.enabled === false}
                    onClick={() => void onDisableAll()}
                />
                <BlockButton size="sm" title={t('mods.installed.openFolder')} subtitle={t('mods.installed.openFolderSub')} onClick={() => reveal.mutate({ target: { kind: 'game', gameId: game.id } })} />
            </div>

            {/* Search · filters · sort; under 1180px the filter strip gets its own row so labels never truncate. */}
            <div className="grid grid-cols-[13rem_minmax(0,1fr)_12rem] items-center gap-3.5 max-[1180px]:grid-cols-[minmax(0,1fr)_12rem]">
                <Input
                    size="sm"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Escape' && search) {
                            e.stopPropagation();
                            setSearch('');
                        }
                    }}
                    placeholder={t('mods.installed.searchPlaceholder')}
                    aria-label={t('mods.installed.searchPlaceholder')}
                    containerClassName="w-full"
                />
                <div className="min-w-0 max-[1180px]:col-span-2 max-[1180px]:row-start-2">
                    <SegTabs<InstalledFilter> size="sm" aria-label={t('mods.installed.filterLabel')} value={filter} onValueChange={setFilter} items={filterItems} />
                </div>
                <div className="min-w-0">
                    <Select<InstalledSort>
                        aria-label={t('mods.installed.sortLabel')}
                        value={sort}
                        onValueChange={setSort}
                        options={(['name', 'recent', 'location', 'status'] as const).map((value) => ({ value, label: t(`mods.installed.sorts.${value}`) }))}
                    />
                </div>
            </div>

            {visible.length === 0 ? (
                <Panel>
                    <EmptyState
                        size="sm"
                        title={t('mods.installed.noMatches')}
                        description={t('mods.installed.noMatchesHint')}
                        action={
                            hasFilters ? (
                                <BlockButton
                                    size="xs"
                                    title={t('mods.installed.clearFilters')}
                                    onClick={() => {
                                        setSearch('');
                                        setFilter('all');
                                    }}
                                />
                            ) : null
                        }
                    />
                </Panel>
            ) : (
                <>
                    <ModCardGrid aria-label={t('mods.tabs.installed')}>
                        {visible.slice(0, limit).map((mod) => (
                            <InstalledCard
                                key={mod.key}
                                mod={mod}
                                gameId={game.id}
                                update={updateMap.get(mod.key)}
                                issue={issues.get(mod.key)}
                                missingLoaders={missingLoaders}
                                onOpenDetails={game.nexusSlug ? onOpenDetails : undefined}
                                onLocalDetails={setLocalMod}
                            />
                        ))}
                    </ModCardGrid>
                    {limit < visible.length ? (
                        <div ref={sentinelRef} className="flex justify-center py-3">
                            <Spinner className="text-muted" />
                        </div>
                    ) : null}
                    {hasFilters ? <p className="text-center text-sm text-muted tabular">{t('mods.installed.showing', { shown: visible.length, total: list.length })}</p> : null}
                </>
            )}
            <LocalModDialog game={game} mod={localMod} onClose={() => setLocalMod(null)} />
            <CheckModsDialog
                game={game}
                ctx={ctx}
                mods={list}
                updateMap={updateMap}
                updates={{
                    ran: updatesOn,
                    loading: updates.isFetching,
                    error: updates.isError ? updates.error : null,
                    data: updates.data,
                    skipped: nexusCount === 0 ? 'noNexus' : !ctx.hasKey ? 'noKey' : null,
                }}
                verify={{ ran: verifyOn, loading: verify.isFetching, error: verify.isError ? verify.error : null, data: verify.data }}
                open={checkOpen}
                onOpenChange={setCheckOpen}
                onCheckAgain={runCheck}
            />
        </div>
    );
}

// ───────────────────────────── card ─────────────────────────────

interface InstalledCardProps {
    mod: InstalledMod;
    gameId: string;
    update: ModUpdate | undefined;
    issue: VerifyReport | undefined;
    missingLoaders: ReadonlySet<ModloaderKind>;
    /** Opens the Nexus details modal (absent when the game has no Nexus page). */
    onOpenDetails?: (modId: number) => void;
    onLocalDetails: (mod: InstalledMod) => void;
}

/** One installed mod. Memoised: unchanged mods keep their object identity across refetches. */
const InstalledCard = memo(function InstalledCard({ mod, gameId, update, issue, missingLoaders, onOpenDetails, onLocalDetails }: InstalledCardProps) {
    const { t, locale } = useI18n();
    const job = useTrackedJob(gameId, mod.nexus?.modId ?? -1, null);
    const progress = typeof job?.progress === 'number' ? job.progress : null;

    const missingLoader = missingLoaderFor(mod, missingLoaders);
    let flag: ModFlag;
    if (isJobActive(job)) flag = { tone: 'busy', label: progress !== null ? t('mods.card.installingPercent', { percent: formatPercent(progress, locale) }) : t('mods.card.installing'), progress };
    else if (issue?.missing.length) flag = { tone: 'warn', label: t('mods.row.filesMissing', { count: issue.missing.length }) };
    else if (issue?.modified.length) flag = { tone: 'warn', label: t('mods.row.filesModified', { count: issue.modified.length }) };
    else if (!mod.archiveAvailable && !mod.enabled) flag = { tone: 'warn', label: t('mods.card.archiveMissing') };
    else if (missingLoader) flag = { tone: 'warn', label: t('mods.row.needsLoader', { loader: loaderShort(t, missingLoader) }) };
    else if (update) flag = { tone: 'update', label: t('mods.card.update', { version: update.latestVersion }) };
    else if (!mod.enabled) flag = { tone: 'off', label: t('mods.card.off') };
    else flag = { tone: 'installed', label: mod.version ? t('mods.card.installedVersion', { version: mod.version }) : t('mods.card.installed') };
    flag.control = <InstalledSwitch gameId={gameId} mod={mod} />;

    const source = mod.source === 'nexus' ? t('app.nexus') : t('mods.row.local');
    return (
        <ModCard
            pictureUrl={mod.pictureUrl}
            name={mod.name}
            by={`${source} · ${targetLabel(t, mod.target)}`}
            summary={mod.summary}
            meta={`${t('mods.row.files', { count: mod.fileCount })} · ${t('mods.row.installedAt', { time: formatRelative(mod.installedAt, locale) })}`}
            flag={flag}
            muted={!mod.enabled}
            onOpen={() => (mod.nexus && onOpenDetails ? onOpenDetails(mod.nexus.modId) : onLocalDetails(mod))}
        />
    );
});
