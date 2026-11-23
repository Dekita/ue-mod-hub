import { useCallback, useRef, useState } from 'react';
import type { DragEvent, ReactNode } from 'react';
import { AlertTriangle, Compass, Download, FileUp, Gamepad2, HardDrive, ListChecks, Package, Plus, Settings2 } from 'lucide-react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { ManagedGame } from '@shared/types';
import { Button, EmptyState, Skeleton, Tabs, TabsContent, TabsList, TabsTrigger, toast } from '@/components/ui';
import { GameArt } from '@/components/game/GameArt';
import { needsModloader } from '@/components/game/labels';
import { isArchiveName } from '@/components/mods/archive-tree';
import { useInstallContext } from '@/components/mods/install-context';
import { LocalInstallDialog } from '@/components/mods/LocalInstallDialog';
import { ModDetailsDialog } from '@/components/mods/ModDetailsDialog';
import { needsLoader } from './installed-logic';
import { Page, PageHeader } from '@/components/shell/Page';
import { skipToken, useActiveGame, useCommandMutation, useCommandQuery } from '@/data';
import { useI18n } from '@/i18n';
import { BrowseView } from './BrowseView';
import { CacheView } from './CacheView';
import { InstalledView } from './InstalledView';
import { ListsView } from './ListsView';

const TABS = ['installed', 'browse', 'lists', 'cache'] as const;
type TabId = (typeof TABS)[number];

const isTab = (value: string): value is TabId => (TABS as readonly string[]).includes(value);

/**
 * Mods area for the active game. Routes:
 *   /mods                → Installed (or Browse when nothing is installed yet)
 *   /mods/<tab>          → installed | browse | lists | cache
 *   /mods/nexus/<modId>  → deep link to a mod's details (opens over Browse)
 *   ?mod=<modId>         → details dialog over the current tab (keeps the tab's scroll position)
 */
export function ModsPage() {
    const { t } = useI18n();
    const params = useParams();
    const { game, isLoading } = useActiveGame();
    const splat = params['*'] ?? '';

    const deepLink = /^nexus\/(\d{1,9})\/?$/.exec(splat);
    if (deepLink) return <Navigate to={`/mods/browse?mod=${deepLink[1]}`} replace />;

    if (!game) {
        return (
            <Page>
                <PageHeader title={t('pages.mods.title')} description={t('pages.mods.description')} />
                {isLoading ? (
                    <Skeleton className="h-64 rounded-xl" />
                ) : (
                    <EmptyState
                        icon={Gamepad2}
                        title={t('pages.noGame')}
                        description={t('pages.noGameHint')}
                        action={
                            <Button asChild variant="primary">
                                <Link to="/settings/games">
                                    <Plus className="size-4" aria-hidden />
                                    {t('pages.addGame')}
                                </Link>
                            </Button>
                        }
                    />
                )}
            </Page>
        );
    }
    return <ModsArea key={game.id} game={game} splat={splat} />;
}

function ModsArea({ game, splat }: { game: ManagedGame; splat: string }) {
    const { t } = useI18n();
    const navigate = useNavigate();
    const [params, setParams] = useSearchParams();
    const mods = useCommandQuery('mods.list', game.valid ? { gameId: game.id } : skipToken);
    const ctx = useInstallContext(game);
    const [archivePath, setArchivePath] = useState<string | null>(null);
    const pick = useCommandMutation('mods.pickLocalArchive', { onSuccess: (path) => (path ? setArchivePath(path) : undefined) });
    const dropDepth = useRef(0);
    const [dragging, setDragging] = useState(false);

    const modParam = Number(params.get('mod'));
    const detailsId = Number.isInteger(modParam) && modParam > 0 ? modParam : null;
    const openDetails = useCallback(
        (modId: number) =>
            setParams((prev) => {
                const next = new URLSearchParams(prev);
                next.set('mod', String(modId));
                return next;
            }),
        [setParams],
    );
    const closeDetails = () =>
        setParams(
            (prev) => {
                const next = new URLSearchParams(prev);
                next.delete('mod');
                return next;
            },
            { replace: true },
        );

    if (!game.valid) {
        return (
            <Page>
                <Header game={game} />
                <EmptyState
                    icon={AlertTriangle}
                    title={t('mods.invalidGame.title', { game: game.name })}
                    description={t('mods.invalidGame.body')}
                    action={
                        <Button asChild variant="primary">
                            <Link to="/settings/games">
                                <Settings2 className="size-4" aria-hidden />
                                {t('mods.invalidGame.action')}
                            </Link>
                        </Button>
                    }
                />
            </Page>
        );
    }

    let tab: TabId;
    if (isTab(splat)) tab = splat;
    else if (splat === '' && mods.isSuccess) return <Navigate to={`/mods/${mods.data.length || !game.nexusSlug ? 'installed' : 'browse'}${params.size ? `?${params}` : ''}`} replace />;
    else tab = 'installed';

    const installFromFile = () => pick.mutate();

    const isFileDrag = (e: DragEvent) => Array.from(e.dataTransfer.types).includes('Files');
    const onDragEnter = (e: DragEvent) => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        dropDepth.current++;
        setDragging(true);
    };
    const onDragLeave = (e: DragEvent) => {
        if (!isFileDrag(e)) return;
        dropDepth.current = Math.max(0, dropDepth.current - 1);
        if (dropDepth.current === 0) setDragging(false);
    };
    const onDragOver = (e: DragEvent) => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
    };
    const onDrop = (e: DragEvent) => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        dropDepth.current = 0;
        setDragging(false);
        const files = Array.from(e.dataTransfer.files);
        if (files.length !== 1) return void toast.warning(t('mods.drop.multiple'));
        const file = files[0];
        if (!file || !isArchiveName(file.name)) return void toast.warning(t('mods.drop.unsupported'));
        let path = '';
        try {
            path = window.api.pathForFile(file);
        } catch {
            path = '';
        }
        if (!path) return void toast.error(t('mods.local.previewFailed'));
        setArchivePath(path);
    };

    const installedCount = mods.data?.length ?? 0;
    const enabledCount = mods.data?.filter((m) => m.enabled).length ?? 0;
    const affected = (mods.data ?? []).filter(needsLoader).length;

    return (
        <div className="relative min-h-full" onDragEnter={onDragEnter} onDragLeave={onDragLeave} onDragOver={onDragOver} onDrop={onDrop}>
            <Page width="wide">
                <Tabs value={tab} onValueChange={(v) => navigate(`/mods/${v}`)}>
                    <Header
                        game={game}
                        installed={mods.data ? { count: installedCount, enabled: enabledCount } : null}
                        actions={
                            <Button icon={FileUp} onClick={installFromFile} loading={pick.isPending}>
                                {t('mods.installFromFile')}
                            </Button>
                        }
                    >
                        <TabsList>
                            <TabsTrigger value="installed" icon={Package} adornment={mods.data ? <span className="text-xs text-fg-subtle tabular">{installedCount}</span> : null}>
                                {t('mods.tabs.installed')}
                            </TabsTrigger>
                            <TabsTrigger value="browse" icon={Compass}>
                                {t('mods.tabs.browse')}
                            </TabsTrigger>
                            <TabsTrigger value="lists" icon={ListChecks}>
                                {t('mods.tabs.lists')}
                            </TabsTrigger>
                            <TabsTrigger value="cache" icon={HardDrive}>
                                {t('mods.tabs.cache')}
                            </TabsTrigger>
                        </TabsList>
                    </Header>

                    {needsModloader(game) && (tab === 'installed' || tab === 'browse') ? (
                        <div role="status" className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2.5">
                            <AlertTriangle className="size-4 shrink-0 text-warning-ink" aria-hidden />
                            <div className="min-w-0 flex-1">
                                <p className="text-sm font-medium text-warning-ink">{t('mods.loader.title')}</p>
                                <p className="text-xs text-fg-muted">
                                    {t('mods.loader.body', { game: game.name })} {affected ? t('mods.loader.affected', { count: affected }) : null}
                                </p>
                            </div>
                            <Button asChild size="sm" variant="primary">
                                <Link to="/settings/games">
                                    <Download className="size-3.5" aria-hidden />
                                    {t('mods.loader.action')}
                                </Link>
                            </Button>
                        </div>
                    ) : null}

                    <TabsContent value="installed">
                        <InstalledView
                            game={game}
                            ctx={ctx}
                            onOpenDetails={openDetails}
                            onInstallFile={installFromFile}
                            onBrowse={() => navigate('/mods/browse')}
                            picking={pick.isPending}
                        />
                    </TabsContent>
                    <TabsContent value="browse">
                        <BrowseView ctx={ctx} onOpenDetails={openDetails} onInstallFile={installFromFile} />
                    </TabsContent>
                    <TabsContent value="lists">
                        <ListsView game={game} />
                    </TabsContent>
                    <TabsContent value="cache">
                        <CacheView game={game} />
                    </TabsContent>
                </Tabs>
            </Page>

            {dragging ? (
                <div className="pointer-events-none fixed top-[var(--titlebar-h)] right-0 bottom-0 left-[var(--sidebar-w)] z-40 flex animate-fade-in items-center justify-center bg-surface-0/75 p-8 backdrop-blur-sm">
                    <div className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-primary-ink/70 bg-surface-1/90 px-16 py-12 text-center shadow-lg">
                        <FileUp className="size-10 text-primary-ink" aria-hidden />
                        <p className="text-lg font-semibold text-fg">{t('mods.drop.title')}</p>
                        <p className="text-sm text-fg-muted">{t('mods.drop.hint')}</p>
                    </div>
                </div>
            ) : null}

            <LocalInstallDialog game={game} archivePath={archivePath} onClose={() => setArchivePath(null)} />
            {detailsId !== null && game.nexusSlug ? <ModDetailsDialog key={detailsId} ctx={ctx} modId={detailsId} open onOpenChange={(open) => (open ? undefined : closeDetails())} /> : null}
        </div>
    );
}

function Header({
    game,
    installed,
    actions,
    children,
}: {
    game: ManagedGame;
    installed?: { count: number; enabled: number } | null;
    actions?: ReactNode;
    children?: ReactNode;
}) {
    const { t } = useI18n();
    return (
        <PageHeader
            title={t('pages.mods.title')}
            description={installed ? t('mods.summary', { game: game.name, count: installed.count, enabled: installed.enabled }) : game.name}
            icon={<GameArt gameKey={game.gameKey} name={game.name} className="h-11 w-20 rounded-md border border-line" muted={!game.valid} />}
            actions={actions}
        >
            {children}
        </PageHeader>
    );
}
