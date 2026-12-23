/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/mods/InstalledView.tsx
* 
* Renders the Installed mods tab: a compact action row (with the game-update notice), search, filter and
* sort on one row, and the mod cards.
* 
*/
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { InstalledMod, ManagedGame } from '@shared/types';
import { BlockButton, EmptyState, ErrorState, Panel, SearchInput, Select, Skeleton, Spinner, Tooltip } from '@/components/ui';
import { missingLoaders as missingLoadersOf } from '@/components/game/modloaders';
import type { InstallContext } from '@/components/mods/install-context';
import { ModCardGrid } from '@/components/mods/ModCard';
import { useProgressive } from '@/components/mods/useProgressive';
import { installedModJobs, queryKeys, skipToken, useChecks, useCommandMutation, useCommandQuery, useDismissedBuild, useGameJobs } from '@/data';
import { useI18n } from '@/i18n';
import { CheckModsDialog } from './CheckModsDialog';
import { InstalledCard } from './InstalledCard';
import { countInstalled, currentReports, filterInstalled, installedBeforeUpdate, issuesByKey, matchUpdates } from './installed-logic';
import type { InstalledFilter, InstalledSort } from './installed-logic';
import { LocalModDialog } from './LocalModDialog';
import { CollectionsDialog } from './CollectionsDialog';

const PAGE = 60;

/**
 * The checks run when the user asks (Check for Updates, Check Again, a finished repair), never
 * because the tab was opened again or the connection came back: the result is kept and shown as it is.
 */
const ON_REQUEST = { retry: false, retryOnMount: false, refetchOnMount: false, refetchOnReconnect: false, gcTime: Infinity } as const;

/**
 * The game-update notice's one line. When the row is too narrow for it the text is cut short, so
 * it then takes focus and shows the whole sentence in a tooltip (hover or Tab). Screen readers
 * always get the whole text: only the paint is clipped.
 */
function GameUpdatedNotice({ text }: { text: string }) {
    // The element is state, not a ref: the tooltip wraps it only while clipped, which mounts a new one.
    const [el, setEl] = useState<HTMLParagraphElement | null>(null);
    const [clipped, setClipped] = useState(false);
    useEffect(() => {
        if (!el) return;
        const measure = () => setClipped(el.scrollWidth > el.clientWidth);
        measure();
        if (typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(measure);
        observer.observe(el);
        return () => observer.disconnect();
    }, [el, text]);
    return (
        // Switched off rather than left out while the text fits: the line stays the same element, so
        // the status region around it is not announced again each time the row's width crosses over.
        <Tooltip content={text} disabled={!clipped} side="bottom" align="start">
            <p ref={setEl} tabIndex={clipped ? 0 : undefined} className="min-w-0 flex-1 truncate">
                {text}
            </p>
        </Tooltip>
    );
}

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
    const queryClient = useQueryClient();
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
    const dismissedBuild = useDismissedBuild((s) => s.dismissed[game.id]);
    const dismissBuild = useDismissedBuild((s) => s.dismiss);
    const updates = useCommandQuery('mods.checkUpdates', updatesOn ? { gameId: game.id } : skipToken, ON_REQUEST);
    const verify = useCommandQuery('mods.verify', verifyOn ? { gameId: game.id } : skipToken, ON_REQUEST);
    // Runs with every check (it needs no Nexus key for loaders from GitHub or a link).
    const loaders = useCommandQuery('modloader.checkUpdates', verifyOn ? { gameId: game.id } : skipToken, ON_REQUEST);
    const requirements = useCommandQuery('mods.missingRequirements', verifyOn && game.nexusSlug ? { gameId: game.id } : skipToken, { retry: false });
    const openFor = useChecks((s) => s.openFor);
    const requestOpen = useChecks((s) => s.requestOpen);
    // A loader installed or updated since: look again, so the dialog shows its new version.
    const loaderVersions = game.modloaders.map((s) => `${s.kind}:${s.installedVersion ?? ''}`).join('|');
    const { refetch: refetchLoaders } = loaders;
    const checkedLoaders = useChecks((s) => s.loaders[game.id]);
    const noteLoaders = useChecks((s) => s.noteLoaders);
    useEffect(() => {
        if (!verifyOn || checkedLoaders === loaderVersions) return;
        noteLoaders(game.id, loaderVersions);
        // The first check has just been asked for (the query runs it); only a change since then looks again.
        if (checkedLoaders !== undefined) void refetchLoaders();
    }, [loaderVersions, checkedLoaders, verifyOn, game.id, noteLoaders, refetchLoaders]);

    const list = useMemo(() => mods.data ?? [], [mods.data]);
    const updateMap = useMemo(() => matchUpdates(list, updates.data), [list, updates.data]);
    // A mod updated, reinstalled or removed since the check has no report: its files are not the ones checked.
    const reports = useMemo(() => currentReports(verify.data, list, verify.dataUpdatedAt), [verify.data, list, verify.dataUpdatedAt]);
    const issues = useMemo(() => issuesByKey(reports), [reports]);
    const jobs = useGameJobs(game.id);
    const cardJobs = useMemo(() => installedModJobs(jobs, game.id, list, updateMap), [jobs, game.id, list, updateMap]);
    const { modloaders } = game;
    const missingLoaders = useMemo(() => missingLoadersOf({ modloaders }), [modloaders]);
    const logicCtx = useMemo(() => ({ updates: updateMap, issues, missingLoaders }), [updateMap, issues, missingLoaders]);
    const visible = useMemo(() => filterInstalled(list, { search: deferredSearch, filter, sort }, logicCtx), [list, deferredSearch, filter, sort, logicCtx]);
    const counts = useMemo(() => countInstalled(list, logicCtx), [list, logicCtx]);
    const olderBuild = useMemo(() => installedBeforeUpdate(list, game.buildId), [list, game.buildId]);
    const { limit, sentinelRef } = useProgressive(visible.length, PAGE, `${deferredSearch}|${filter}|${sort}`);

    const reveal = useCommandMutation('app.reveal');
    const setAll = useCommandMutation('mods.setAllEnabled', {
        successToast: (_r, args) => (args.enabled ? t('mods.installed.enabledAll') : t('mods.installed.disabledAll')),
    });
    // Switched-off mods keep their files, so nothing here can be lost by switching everything off.
    const onDisableAll = () => setAll.mutate({ gameId: game.id, enabled: false });
    const [collectionsOpen, setCollectionsOpen] = useState(false);

    const nexusCount = list.filter((m) => m.nexus).length;
    const canCheckUpdates = nexusCount > 0 && ctx.hasKey;
    const hasFilters = search.trim() !== '' || filter !== 'all';

    /** "Check for Updates": the mod loader and mod update checks (when possible) plus a file verification, then the results table. */
    const runCheck = (fresh = true) => {
        if (canCheckUpdates) {
            if (updatesOn) {
                // Not asked for just now (the startup check's message): its answer is shown as it is
                // for as long as it is kept, unless the mods changed since.
                if (fresh || updates.isStale) void updates.refetch();
            } else {
                // Asked for now: an answer another screen cached a while ago does not stand in for it
                // (the startup check's own answer, seconds old, does).
                if (fresh) void queryClient.invalidateQueries({ queryKey: queryKeys.command('mods.checkUpdates', { gameId: game.id }), refetchType: 'none' });
                setCheck('updates', game.id, true);
            }
        }
        if (verifyOn) {
            if (fresh) {
                void verify.refetch();
                void loaders.refetch();
                if (game.nexusSlug) void requirements.refetch();
            }
        } else setCheck('verify', game.id, true);
        setCheckOpen(true);
    };
    // The startup check's message asked for a game's results. The request is used up here either
    // way: one for another game is dropped, or it would open that game's dialog by itself later.
    const runCheckRef = useRef(runCheck);
    runCheckRef.current = runCheck;
    const listLoading = mods.isLoading;
    useEffect(() => {
        // Not before the list is here: what can be checked depends on the mods in it.
        if (openFor === null || listLoading) return;
        requestOpen(null);
        if (openFor === game.id) runCheckRef.current(false);
    }, [openFor, listLoading, game.id, requestOpen]);

    if (mods.isLoading) {
        return (
            <div className="flex flex-col gap-3" aria-busy>
                <Skeleton className="h-[37px] rounded-lg" />
                <Skeleton className="h-[34px] rounded-lg" />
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

    const checkDialog = (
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
            verify={{ ran: verifyOn, loading: verify.isFetching, error: verify.isError ? verify.error : null, data: reports }}
            loaders={{ ran: verifyOn, loading: loaders.isFetching, error: loaders.isError ? loaders.error : null, data: loaders.data }}
            requirements={{ ran: verifyOn, loading: requirements.isFetching, error: requirements.isError ? requirements.error : null, data: requirements.data }}
            open={checkOpen}
            onOpenChange={setCheckOpen}
            onCheckAgain={() => runCheck()}
        />
    );

    if (list.length === 0) {
        return (
            <>
                <Panel>
                    <EmptyState
                        title={t('mods.installed.empty')}
                        description={t('mods.installed.emptyHint')}
                        action={
                            <>
                                {game.nexusSlug ? <BlockButton variant="primary" size="md" tooltip={t('tips.mods.browse')} title={t('mods.installed.browse')} subtitle={t('mods.installed.browseSub')} onClick={onBrowse} /> : null}
                                <BlockButton size="md" tooltip={t('tips.mods.addFromZip')} title={t('mods.page.addFromZip')} subtitle={t('mods.page.addFromZipSub')} onClick={onInstallFile} loading={picking} />
                            </>
                        }
                    />
                </Panel>
                {/* No mods, but the startup check's message can still ask for the mod loaders' results. */}
                {checkDialog}
            </>
        );
    }

    const filterItems = (['all', 'enabled', 'disabled', 'updates', 'problems'] as const).map((value) => ({
        value,
        label: `${t(`mods.installed.filters.${value}`)} · ${counts[value]}`,
        disabled: value === 'updates' && !updatesOn,
    }));

    const notice = olderBuild.length > 0 && game.buildId && dismissedBuild !== game.buildId ? t('mods.installed.gameUpdated', { count: olderBuild.length, game: game.name }) : null;

    return (
        <div className="flex flex-col gap-3">
            {/* One compact row of actions; the game-update notice takes the rest of it (its own line when narrow). */}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-3">
                <BlockButton size="xs" tooltip={t('tips.mods.checkMods')} title={t('mods.installed.checkMods')} loading={updates.isFetching || verify.isFetching || loaders.isFetching} onClick={() => runCheck()} />
                <BlockButton
                    size="xs"
                    tooltip={t('tips.mods.enableAll')}
                    title={t('mods.installed.enableAll')}
                    disabled={counts.disabled === 0}
                    loading={setAll.isPending && setAll.variables?.enabled === true}
                    onClick={() => setAll.mutate({ gameId: game.id, enabled: true })}
                />
                <BlockButton
                    size="xs"
                    tooltip={t('tips.mods.disableAll')}
                    title={t('mods.installed.disableAll')}
                    disabled={counts.enabled === 0}
                    loading={setAll.isPending && setAll.variables?.enabled === false}
                    onClick={onDisableAll}
                />
                <BlockButton size="xs" tooltip={t('tips.mods.collections')} title={t('mods.installed.collections')} onClick={() => setCollectionsOpen(true)} />
                <BlockButton size="xs" tooltip={t('tips.mods.openFolder')} title={t('mods.installed.openFolder')} onClick={() => reveal.mutate({ target: { kind: 'game', gameId: game.id } })} />
                {notice ? (
                    <div role="status" data-testid="game-updated" className="umh-inset ml-1 flex min-w-[18rem] flex-1 items-center gap-2 py-0.5 pr-0.5 pl-3 text-sm text-text max-[700px]:ml-0">
                        <GameUpdatedNotice text={notice} />
                        <BlockButton
                            size="xs"
                            variant="ghost"
                            className="shrink-0 [--blk-h:28px]"
                            title={t('common.dismiss')}
                            aria-label={t('mods.installed.gameUpdatedDismiss')}
                            onClick={() => (game.buildId ? dismissBuild(game.id, game.buildId) : undefined)}
                        />
                    </div>
                ) : null}
            </div>

            {/* Search · show · sort on one row. */}
            <div className="grid grid-cols-[minmax(0,1fr)_12rem_12rem] items-center gap-3 max-[700px]:grid-cols-2">
                <SearchInput
                    size="sm"
                    value={search}
                    onValueChange={setSearch}
                    placeholder={t('mods.installed.searchPlaceholder')}
                    aria-label={t('mods.installed.searchPlaceholder')}
                    clearLabel={t('common.clear')}
                    containerClassName="w-full max-[700px]:col-span-2"
                />
                <div className="min-w-0">
                    <Select<InstalledFilter> size="sm" aria-label={t('mods.installed.filterLabel')} value={filter} onValueChange={setFilter} options={filterItems} />
                </div>
                <div className="min-w-0">
                    <Select<InstalledSort>
                        size="sm"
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
                                    tooltip={t('tips.mods.clearFilters')} title={t('mods.installed.clearFilters')}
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
                                job={cardJobs.get(mod.key)}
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
            {collectionsOpen ? <CollectionsDialog game={game} open={collectionsOpen} onOpenChange={setCollectionsOpen} /> : null}
            {checkDialog}
        </div>
    );
}
