import { memo, useDeferredValue, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { create } from 'zustand';
import {
    AlertTriangle,
    ArrowUpCircle,
    CheckCircle2,
    Compass,
    ExternalLink as ExternalLinkIcon,
    FileUp,
    FolderOpen,
    Info,
    ListFilter,
    MoreHorizontal,
    Package,
    Power,
    PowerOff,
    RefreshCw,
    Search,
    ShieldCheck,
    Trash2,
    Wrench,
    X,
} from 'lucide-react';
import type { InstalledMod, ManagedGame, ModUpdate, VerifyReport } from '@shared/types';
import {
    Badge,
    Button,
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
    EmptyState,
    ErrorState,
    IconButton,
    Input,
    Select,
    Skeleton,
    Spinner,
    Switch,
    Tooltip,
    confirm,
    toast,
} from '@/components/ui';
import { PlainText, openExternal } from '@/components/safe';
import { canInstallDirectly } from '@/components/mods/install-context';
import type { InstallContext } from '@/components/mods/install-context';
import { isJobActive, useInstallNexus, useTrackedJob } from '@/components/mods/install-tracker';
import { ModArt } from '@/components/mods/ModArt';
import { nexusFileUrl, nexusModUrl } from '@/components/mods/nexus';
import { revealTargetFor, targetLabel } from '@/components/mods/targets';
import { useProgressive } from '@/components/mods/useProgressive';
import { skipToken, useCommandMutation, useCommandQuery, useUiStore } from '@/data';
import { cn } from '@/lib/cn';
import { formatPercent, formatRelative } from '@/lib/format';
import { useI18n } from '@/i18n';
import { countInstalled, filterInstalled, issuesByKey, matchUpdates, needsLoader } from './installed-logic';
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
    const deferredSearch = useDeferredValue(search);

    const updatesOn = useChecks((s) => s.updates[game.id] ?? false);
    const verifyOn = useChecks((s) => s.verify[game.id] ?? false);
    const setCheck = useChecks((s) => s.set);
    const updates = useCommandQuery('mods.checkUpdates', updatesOn ? { gameId: game.id } : skipToken, { retry: false });
    const verify = useCommandQuery('mods.verify', verifyOn ? { gameId: game.id } : skipToken, { retry: false });

    const list = useMemo(() => mods.data ?? [], [mods.data]);
    const updateMap = useMemo(() => matchUpdates(list, updates.data), [list, updates.data]);
    const issues = useMemo(() => issuesByKey(verify.data), [verify.data]);
    const loaderMissing = game.modloader.state === 'notInstalled';
    const logicCtx = useMemo(() => ({ updates: updateMap, issues, loaderMissing }), [updateMap, issues, loaderMissing]);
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
    const hasFilters = search.trim() !== '' || filter !== 'all';

    if (mods.isLoading) {
        return (
            <div className="flex flex-col gap-2" aria-busy>
                <Skeleton className="mb-2 h-8 w-full max-w-xl" />
                {Array.from({ length: 6 }, (_, i) => (
                    <Skeleton key={i} className="h-16 rounded-xl" />
                ))}
            </div>
        );
    }
    if (mods.isError) return <ErrorState error={mods.error} onRetry={() => void mods.refetch()} retrying={mods.isFetching} />;

    if (list.length === 0) {
        return (
            <EmptyState
                icon={Package}
                title={t('mods.installed.empty')}
                description={t('mods.installed.emptyHint')}
                action={
                    <>
                        {game.nexusSlug ? (
                            <Button variant="primary" icon={Compass} onClick={onBrowse}>
                                {t('mods.installed.browse')}
                            </Button>
                        ) : null}
                        <Button icon={FileUp} onClick={onInstallFile} loading={picking}>
                            {t('mods.installFromFile')}
                        </Button>
                    </>
                }
            />
        );
    }

    const filterOptions = (['all', 'enabled', 'disabled', 'updates', 'problems'] as const).map((value) => ({
        value,
        label: (
            <span className="flex items-center gap-2">
                {t(`mods.installed.filters.${value}`)}
                <span className="text-fg-subtle tabular">{counts[value]}</span>
            </span>
        ),
        disabled: value === 'updates' && !updatesOn,
    }));

    return (
        <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
                <Input
                    icon={Search}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={t('mods.installed.searchPlaceholder')}
                    aria-label={t('mods.installed.searchPlaceholder')}
                    containerClassName="w-60 max-[1100px]:w-48"
                    trailing={search ? <IconButton icon={X} size="xs" label={t('common.clear')} tooltip={false} onClick={() => setSearch('')} /> : null}
                />
                <Select<InstalledFilter> aria-label={t('mods.installed.filterLabel')} className="w-44" value={filter} onValueChange={setFilter} options={filterOptions} />
                <Select<InstalledSort>
                    aria-label={t('mods.installed.sortLabel')}
                    className="w-40"
                    value={sort}
                    onValueChange={setSort}
                    options={(['name', 'recent', 'location', 'status'] as const).map((value) => ({ value, label: t(`mods.installed.sorts.${value}`) }))}
                />
                <div className="ml-auto flex items-center gap-1.5">
                    <Tooltip content={nexusCount === 0 ? t('mods.installed.noNexusUpdates') : !ctx.hasKey ? t('mods.install.noKey') : undefined}>
                        <span>
                            <Button
                                size="md"
                                icon={RefreshCw}
                                loading={updates.isFetching}
                                disabled={nexusCount === 0 || !ctx.hasKey}
                                onClick={() => (updatesOn ? void updates.refetch() : setCheck('updates', game.id, true))}
                            >
                                {t('mods.installed.checkUpdates')}
                            </Button>
                        </span>
                    </Tooltip>
                    <Button icon={ShieldCheck} loading={verify.isFetching} onClick={() => (verifyOn ? void verify.refetch() : setCheck('verify', game.id, true))}>
                        {t('mods.installed.verifyAll')}
                    </Button>
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <IconButton icon={MoreHorizontal} label={t('mods.installed.bulk')} variant="secondary" loading={setAll.isPending} />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                            <DropdownMenuItem icon={Power} disabled={counts.disabled === 0} onSelect={() => setAll.mutate({ gameId: game.id, enabled: true })}>
                                {t('mods.installed.enableAll')}
                            </DropdownMenuItem>
                            <DropdownMenuItem icon={PowerOff} disabled={counts.enabled === 0} onSelect={() => void onDisableAll()}>
                                {t('mods.installed.disableAll')}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem icon={FolderOpen} onSelect={() => reveal.mutate({ target: { kind: 'game', gameId: game.id } })}>
                                {t('common.openFolder')}
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                </div>
            </div>

            {updatesOn ? (
                <UpdatesBar
                    ctx={ctx}
                    updates={updateMap}
                    loading={updates.isLoading}
                    error={updates.isError ? updates.error : null}
                    onRetry={() => void updates.refetch()}
                    onShow={() => setFilter('updates')}
                    onHide={() => setCheck('updates', game.id, false)}
                />
            ) : null}
            {verifyOn ? (
                <VerifyPanel
                    game={game}
                    mods={list}
                    reports={verify.data}
                    loading={verify.isLoading}
                    error={verify.isError ? verify.error : null}
                    onRetry={() => void verify.refetch()}
                    onHide={() => setCheck('verify', game.id, false)}
                />
            ) : null}

            {visible.length === 0 ? (
                <EmptyState
                    size="sm"
                    icon={ListFilter}
                    title={t('mods.installed.noMatches')}
                    description={t('mods.installed.noMatchesHint')}
                    action={
                        hasFilters ? (
                            <Button
                                size="sm"
                                onClick={() => {
                                    setSearch('');
                                    setFilter('all');
                                }}
                            >
                                {t('mods.installed.clearFilters')}
                            </Button>
                        ) : null
                    }
                />
            ) : (
                <>
                    <ul className="flex flex-col gap-1.5" aria-label={t('mods.tabs.installed')}>
                        {visible.slice(0, limit).map((mod) => {
                            const update = updateMap.get(mod.key);
                            return (
                                <ModRow
                                    key={mod.key}
                                    mod={mod}
                                    gameId={game.id}
                                    nexusSlug={game.nexusSlug}
                                    update={update}
                                    updateDirect={update ? canInstallDirectly(ctx, update.modId, update.latestFileId) : false}
                                    issue={issues.get(mod.key)}
                                    loaderMissing={loaderMissing}
                                    onDetails={mod.nexus ? onOpenDetails : undefined}
                                    onLocalDetails={setLocalMod}
                                />
                            );
                        })}
                    </ul>
                    {limit < visible.length ? (
                        <div ref={sentinelRef} className="flex justify-center py-3">
                            <Spinner className="text-fg-subtle" />
                        </div>
                    ) : null}
                    {hasFilters ? <p className="text-center text-xs text-fg-subtle tabular">{t('mods.installed.showing', { shown: visible.length, total: list.length })}</p> : null}
                </>
            )}
            <LocalModDialog game={game} mod={localMod} onClose={() => setLocalMod(null)} />
        </div>
    );
}

// ───────────────────────────── updates ─────────────────────────────

function Bar({ tone, icon: Icon, children, actions }: { tone: 'info' | 'success' | 'warning' | 'danger'; icon: typeof Info; children: ReactNode; actions?: ReactNode }) {
    const tones = {
        info: 'border-info/35 bg-info/10 [--ink:var(--c-info-ink)]',
        success: 'border-success/35 bg-success/10 [--ink:var(--c-success-ink)]',
        warning: 'border-warning/40 bg-warning/10 [--ink:var(--c-warning-ink)]',
        danger: 'border-danger/40 bg-danger/10 [--ink:var(--c-danger-ink)]',
    } as const;
    return (
        <div role="status" className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-3 py-2', tones[tone])}>
            <Icon className="size-4 shrink-0 text-[var(--ink)]" aria-hidden />
            <div className="min-w-0 flex-1 text-sm">{children}</div>
            {actions ? <div className="flex shrink-0 items-center gap-1.5">{actions}</div> : null}
        </div>
    );
}

function UpdatesBar({
    ctx,
    updates,
    loading,
    error,
    onRetry,
    onShow,
    onHide,
}: {
    ctx: InstallContext;
    updates: ReadonlyMap<string, ModUpdate>;
    loading: boolean;
    error: Error | null;
    onRetry: () => void;
    onShow: () => void;
    onHide: () => void;
}) {
    const { t } = useI18n();
    const install = useInstallNexus({ quiet: true });
    const [running, setRunning] = useState(false);
    const hide = <IconButton icon={X} size="sm" label={t('mods.verify.hide')} onClick={onHide} />;
    if (loading) {
        return (
            <Bar tone="info" icon={Info}>
                <span className="flex items-center gap-2 text-fg-muted">
                    <Spinner size="xs" />
                    {t('mods.installed.checkUpdates')}…
                </span>
            </Bar>
        );
    }
    if (error) {
        return (
            <Bar tone="danger" icon={AlertTriangle} actions={<>{<Button size="sm" onClick={onRetry}>{t('common.retry')}</Button>}{hide}</>}>
                <span className="text-fg">{error.message}</span>
            </Bar>
        );
    }
    if (updates.size === 0) {
        return (
            <Bar tone="success" icon={CheckCircle2} actions={hide}>
                {t('mods.installed.upToDate')}
            </Bar>
        );
    }
    const direct = [...updates.values()].filter((u) => canInstallDirectly(ctx, u.modId, u.latestFileId));
    const onUpdateAll = async () => {
        const ok = await confirm({
            title: t('mods.installed.updateAllTitle', { count: direct.length }),
            description: t('mods.installed.updateAllBody'),
            body: (
                <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto text-sm">
                    {direct.map((u) => (
                        <li key={u.modKey} className="flex gap-2">
                            <PlainText text={u.name} className="min-w-0 flex-1 truncate" />
                            <span className="shrink-0 text-xs text-fg-muted tabular">
                                v{u.installedVersion} → v{u.latestVersion}
                            </span>
                        </li>
                    ))}
                </ul>
            ),
            confirmLabel: t('mods.installed.updateAll', { count: direct.length }),
        });
        if (!ok) return;
        setRunning(true);
        try {
            for (const u of direct) await install.mutateAsync({ gameId: ctx.game.id, modId: u.modId, fileId: u.latestFileId }).catch(() => undefined);
            toast.info(t('mods.install.started'), { action: { label: t('activity.open'), onClick: () => useUiStore.getState().setActivityOpen(true) } });
        } finally {
            setRunning(false);
        }
    };
    return (
        <Bar
            tone="info"
            icon={ArrowUpCircle}
            actions={
                <>
                    <Button size="sm" variant="ghost" onClick={onShow}>
                        {t('mods.installed.filters.updates')}
                    </Button>
                    <Tooltip content={direct.length === 0 ? t('mods.installed.updateAllPremium') : undefined}>
                        <span>
                            <Button size="sm" variant="primary" icon={ArrowUpCircle} loading={running} disabled={direct.length === 0} onClick={() => void onUpdateAll()}>
                                {t('mods.installed.updateAll', { count: direct.length || updates.size })}
                            </Button>
                        </span>
                    </Tooltip>
                    {hide}
                </>
            }
        >
            <span className="font-medium text-fg">{t('mods.installed.updatesFound', { count: updates.size })}</span>
        </Bar>
    );
}

// ───────────────────────────── verify ─────────────────────────────

function VerifyPanel({
    game,
    mods,
    reports,
    loading,
    error,
    onRetry,
    onHide,
}: {
    game: ManagedGame;
    mods: InstalledMod[];
    reports: VerifyReport[] | undefined;
    loading: boolean;
    error: Error | null;
    onRetry: () => void;
    onHide: () => void;
}) {
    const { t } = useI18n();
    const repair = useCommandMutation('mods.repair');
    const hide = <IconButton icon={X} size="sm" label={t('mods.verify.hide')} onClick={onHide} />;
    if (loading) {
        return (
            <Bar tone="info" icon={ShieldCheck}>
                <span className="flex items-center gap-2 text-fg-muted">
                    <Spinner size="xs" />
                    {t('mods.verify.checking')}
                </span>
            </Bar>
        );
    }
    if (error) {
        return (
            <Bar tone="danger" icon={AlertTriangle} actions={<>{<Button size="sm" onClick={onRetry}>{t('common.retry')}</Button>}{hide}</>}>
                <span className="text-fg">{error.message}</span>
            </Bar>
        );
    }
    const bad = (reports ?? []).filter((r) => !r.ok);
    if (bad.length === 0) {
        return (
            <Bar tone="success" icon={ShieldCheck} actions={hide}>
                {t('mods.verify.allOk', { count: reports?.length ?? 0 })}
            </Bar>
        );
    }
    const byKey = new Map(mods.map((m) => [m.key, m]));
    const repairable = bad.filter((r) => byKey.get(r.modKey)?.archiveAvailable);
    const onRepairAll = () => {
        for (const r of repairable) repair.mutate({ gameId: game.id, modKey: r.modKey });
        toast.info(t('mods.row.repairStarted', { name: repairable.length === 1 ? (repairable[0]?.name ?? '') : `${repairable.length}` }), {
            action: { label: t('activity.open'), onClick: () => useUiStore.getState().setActivityOpen(true) },
        });
    };
    return (
        <section className="rounded-lg border border-warning/40 bg-warning/10" aria-labelledby="verify-title">
            <div className="flex flex-wrap items-center gap-3 px-3 py-2">
                <AlertTriangle className="size-4 shrink-0 text-warning-ink" aria-hidden />
                <div className="min-w-0 flex-1">
                    <h3 id="verify-title" className="text-sm font-medium text-fg">
                        {t('mods.verify.problems', { count: bad.length })}
                    </h3>
                    <p className="text-xs text-fg-muted">{t('mods.verify.problemsHint')}</p>
                </div>
                {repairable.length > 1 ? (
                    <Button size="sm" variant="primary" icon={Wrench} onClick={onRepairAll}>
                        {t('mods.verify.repairAll')}
                    </Button>
                ) : null}
                {hide}
            </div>
            <ul className="flex flex-col divide-y divide-warning/20 border-t border-warning/25">
                {bad.map((report) => {
                    const mod = byKey.get(report.modKey);
                    const files = [...report.missing.map((f) => ({ f, kind: 'missing' as const })), ...report.modified.map((f) => ({ f, kind: 'modified' as const }))];
                    return (
                        <li key={report.modKey} className="flex items-start gap-3 px-3 py-2">
                            <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                    <PlainText text={report.name} className="text-sm font-medium" />
                                    {report.missing.length ? <Badge tone="danger">{t('mods.row.filesMissing', { count: report.missing.length })}</Badge> : null}
                                    {report.modified.length ? <Badge tone="warning">{t('mods.row.filesModified', { count: report.modified.length })}</Badge> : null}
                                </div>
                                <ul className="selectable mt-1 flex flex-col gap-0.5 font-mono text-2xs text-fg-muted">
                                    {files.slice(0, 4).map(({ f, kind }) => (
                                        <li key={`${kind}:${f}`} className="truncate" title={f}>
                                            <span className={kind === 'missing' ? 'text-danger-ink' : 'text-warning-ink'}>{t(kind === 'missing' ? 'mods.verify.missing' : 'mods.verify.modified')}</span> <PlainText text={f} />
                                        </li>
                                    ))}
                                    {files.length > 4 ? <li className="font-sans text-fg-subtle">{t('mods.verify.more', { count: files.length - 4 })}</li> : null}
                                </ul>
                            </div>
                            {mod?.archiveAvailable ? (
                                <Button
                                    size="sm"
                                    icon={Wrench}
                                    loading={repair.isPending && repair.variables?.modKey === report.modKey}
                                    onClick={() =>
                                        repair.mutate(
                                            { gameId: game.id, modKey: report.modKey },
                                            {
                                                onSuccess: () =>
                                                    toast.info(t('mods.row.repairStarted', { name: report.name }), {
                                                        action: { label: t('activity.open'), onClick: () => useUiStore.getState().setActivityOpen(true) },
                                                    }),
                                            },
                                        )
                                    }
                                >
                                    {t('mods.verify.repair')}
                                </Button>
                            ) : (
                                <span className="shrink-0 text-xs text-fg-muted">{t('mods.verify.cantRepair')}</span>
                            )}
                        </li>
                    );
                })}
            </ul>
        </section>
    );
}

// ───────────────────────────── row ─────────────────────────────

interface ModRowProps {
    mod: InstalledMod;
    gameId: string;
    nexusSlug: string | null;
    update: ModUpdate | undefined;
    /** The update can be installed from here (Premium, or the file is cached). */
    updateDirect: boolean;
    issue: VerifyReport | undefined;
    loaderMissing: boolean;
    onDetails?: (modId: number) => void;
    onLocalDetails: (mod: InstalledMod) => void;
}

/** One installed mod. Memoised: unchanged mods keep their object identity across refetches. */
const ModRow = memo(function ModRow({ mod, gameId, nexusSlug, update, updateDirect, issue, loaderMissing, onDetails, onLocalDetails }: ModRowProps) {
    const { t, locale } = useI18n();
    const setEnabled = useCommandMutation('mods.setEnabled');
    const uninstall = useCommandMutation('mods.uninstall', { successToast: t('mods.row.uninstalled', { name: mod.name }) });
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

    const checked = setEnabled.isPending && setEnabled.variables ? setEnabled.variables.enabled : mod.enabled;
    const cantEnable = !mod.enabled && !mod.archiveAvailable;
    const loaderProblem = loaderMissing && needsLoader(mod);
    const modUrl = mod.nexus && nexusSlug ? nexusModUrl(nexusSlug, mod.nexus.modId) : null;

    const onToggle = async (next: boolean) => {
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

    const onUninstall = async () => {
        const ok = await confirm({
            title: t('mods.row.uninstallTitle', { name: mod.name }),
            description: t('mods.row.uninstallBody'),
            confirmLabel: t('mods.row.uninstall'),
            tone: 'danger',
        });
        if (ok) uninstall.mutate({ gameId, modKey: mod.key });
    };

    const openDetails = () => (mod.nexus && onDetails ? onDetails(mod.nexus.modId) : onLocalDetails(mod));

    return (
        <li
            className={cn(
                'group flex items-center gap-3 rounded-xl border bg-surface-1 py-2 pr-2 pl-2 transition-colors [contain-intrinsic-size:auto_64px] [content-visibility:auto]',
                issue || cantEnable ? 'border-warning/40' : 'border-line hover:border-line-strong',
                uninstall.isPending && 'opacity-60',
            )}
        >
            <button
                type="button"
                onClick={openDetails}
                className="shrink-0 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                tabIndex={-1}
                aria-hidden
            >
                <ModArt url={mod.pictureUrl} muted={!mod.enabled} className="h-12 w-[84px] rounded-lg border border-line" />
            </button>
            <div className="min-w-0 flex-1">
                <div className="flex min-w-0 items-center gap-2">
                    <button
                        type="button"
                        onClick={openDetails}
                        className={cn(
                            'min-w-0 truncate rounded text-left text-sm font-semibold hover:underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus',
                            mod.enabled ? 'text-fg' : 'text-fg-muted',
                        )}
                        title={mod.name}
                    >
                        <PlainText text={mod.name} />
                    </button>
                    {mod.version ? <span className="shrink-0 text-xs text-fg-subtle tabular">v{mod.version}</span> : null}
                    <div className="flex min-w-0 shrink items-center gap-1 overflow-hidden">
                        {!mod.enabled ? <Badge>{t('mods.row.disabled')}</Badge> : null}
                        {update ? (
                            <Badge tone="info" icon={ArrowUpCircle}>
                                v{update.latestVersion}
                            </Badge>
                        ) : null}
                        {!mod.archiveAvailable ? (
                            <Tooltip content={t('mods.row.archiveMissingHint')}>
                                <span tabIndex={0} className="rounded-full focus-visible:outline-2 focus-visible:outline-focus">
                                    <Badge tone="warning" icon={AlertTriangle}>
                                        {t('mods.row.archiveMissing')}
                                    </Badge>
                                </span>
                            </Tooltip>
                        ) : null}
                        {loaderProblem ? (
                            <Tooltip content={t('mods.row.needsLoaderHint')}>
                                <span tabIndex={0} className="rounded-full focus-visible:outline-2 focus-visible:outline-focus">
                                    <Badge tone="warning">{t('mods.row.needsLoader')}</Badge>
                                </span>
                            </Tooltip>
                        ) : null}
                        {issue?.missing.length ? <Badge tone="danger">{t('mods.row.filesMissing', { count: issue.missing.length })}</Badge> : null}
                        {issue?.modified.length ? <Badge tone="warning">{t('mods.row.filesModified', { count: issue.modified.length })}</Badge> : null}
                    </div>
                </div>
                <p className="mt-0.5 flex min-w-0 items-center gap-1.5 truncate text-xs text-fg-muted">
                    <span className="shrink-0">{mod.source === 'nexus' ? t('app.nexus') : t('mods.row.local')}</span>
                    <span aria-hidden className="text-fg-subtle">
                        ·
                    </span>
                    <span className="shrink-0" title={t('mods.row.location')}>
                        {targetLabel(t, mod.target)}
                    </span>
                    <span aria-hidden className="text-fg-subtle">
                        ·
                    </span>
                    <span className="shrink-0 tabular">{t('mods.row.files', { count: mod.fileCount })}</span>
                    <span aria-hidden className="text-fg-subtle max-[1100px]:hidden">
                        ·
                    </span>
                    <span className="truncate max-[1100px]:hidden">{t('mods.row.installedAt', { time: formatRelative(mod.installedAt, locale) })}</span>
                </p>
            </div>

            {update && nexusSlug ? <RowUpdateButton gameId={gameId} nexusSlug={nexusSlug} update={update} direct={updateDirect} /> : null}

            <Tooltip content={cantEnable ? t('mods.row.archiveMissingHint') : undefined}>
                <span className="flex shrink-0 items-center px-1">
                    <Switch
                        checked={checked}
                        onCheckedChange={(next) => void onToggle(next)}
                        disabled={setEnabled.isPending || cantEnable || uninstall.isPending}
                        aria-label={t('mods.row.toggle', { name: mod.name })}
                    />
                </span>
            </Tooltip>

            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    <IconButton icon={MoreHorizontal} label={t('common.moreActions')} size="sm" loading={repair.isPending || verify.isPending || uninstall.isPending} />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                    <DropdownMenuItem icon={Info} onSelect={openDetails}>
                        {t('mods.row.details')}
                    </DropdownMenuItem>
                    <DropdownMenuItem icon={ShieldCheck} onSelect={() => verify.mutate({ gameId, modKey: mod.key })}>
                        {t('mods.row.verify')}
                    </DropdownMenuItem>
                    <DropdownMenuItem icon={Wrench} disabled={!mod.archiveAvailable} onSelect={() => repair.mutate({ gameId, modKey: mod.key })}>
                        {t('mods.row.repair')}
                    </DropdownMenuItem>
                    {mod.nexus && !mod.archiveAvailable && onDetails ? (
                        <DropdownMenuItem icon={RefreshCw} onSelect={() => onDetails(mod.nexus?.modId ?? 0)}>
                            {t('mods.row.reinstall')}
                        </DropdownMenuItem>
                    ) : null}
                    {modUrl ? (
                        <DropdownMenuItem icon={ExternalLinkIcon} onSelect={() => void openExternal(modUrl)}>
                            {t('mods.row.openNexus')}
                        </DropdownMenuItem>
                    ) : null}
                    <DropdownMenuItem icon={FolderOpen} onSelect={() => reveal.mutate({ target: revealTargetFor(gameId, mod.target) })}>
                        {t('mods.row.reveal')}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem icon={Trash2} tone="danger" onSelect={() => void onUninstall()}>
                        {t('mods.row.uninstall')}
                    </DropdownMenuItem>
                </DropdownMenuContent>
            </DropdownMenu>
        </li>
    );
});

function RowUpdateButton({ gameId, nexusSlug, update, direct }: { gameId: string; nexusSlug: string; update: ModUpdate; direct: boolean }) {
    const { t, locale } = useI18n();
    const job = useTrackedJob(gameId, update.modId, update.latestFileId);
    const install = useInstallNexus();
    const premiumFailed = job?.state === 'failed' && job.error?.code === 'NEXUS_PREMIUM_REQUIRED';
    if (isJobActive(job) || install.isPending) {
        return (
            <Button size="sm" loading disabled>
                <span className="tabular">{job?.progress ? formatPercent(job.progress, locale) : t('mods.install.installing')}</span>
            </Button>
        );
    }
    if (!direct || premiumFailed) {
        const url = nexusFileUrl(nexusSlug, update.modId, update.latestFileId);
        if (!url) return null;
        return (
            <Tooltip content={`${t('mods.row.updateTo', { version: update.latestVersion })} · ${t('mods.install.mmDownload')}`}>
                <Button size="sm" variant="secondary" icon={ArrowUpCircle} iconRight={ExternalLinkIcon} onClick={() => void openExternal(url)}>
                    {t('mods.row.update')}
                </Button>
            </Tooltip>
        );
    }
    return (
        <Tooltip content={t('mods.row.updateTo', { version: update.latestVersion })}>
            <Button size="sm" variant="primary" icon={ArrowUpCircle} onClick={() => install.mutate({ gameId, modId: update.modId, fileId: update.latestFileId })}>
                {t('mods.row.update')}
            </Button>
        </Tooltip>
    );
}
