/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/logs/LogsPage.tsx
* 
* Renders the virtualized log viewer page for browsing and filtering the app, UE4SS and DNA log lines.
* 
*/
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { LogSource } from '@shared/types';
import { BlockButton, ErrorState, SearchInput, SegTabs, Switch, Tabs, TabsList, TabsTrigger, toast } from '@/components/ui';
import { Page } from '@/components/shell/Page';
import { loaderStatus } from '@/components/game/modloaders';
import { skipToken, useActiveGame, useCommandMutation, useCommandQuery } from '@/data';
import { call } from '@/lib/api';
import { useI18n } from '@/i18n';
import { filterLines, parseLog } from './log-lines';
import type { LevelFilter } from './log-lines';
import { InsetMessage, LogPanel } from './LogPanel';
import { VirtualLog } from './VirtualLog';

export function LogsPage() {
    const { t } = useI18n();
    const navigate = useNavigate();
    const params = useParams();
    const source: LogSource = params.source === 'ue4ss' || params.source === 'dna' ? params.source : 'app';
    const { game } = useActiveGame();
    // UE4SS and DNA logs belong to the active game; the app log to nobody.
    const loader = source === 'app' ? null : source;
    const loaderName = loader ? t(`logs.loaders.${loader}`) : '';
    const gameId = loader ? (game?.id ?? null) : null;

    return (
        <Page className="h-full min-h-[520px] pb-6">
            {/* No visible heading: the tabs open the page, like the other pages' control bars. */}
            <h1 className="sr-only">{t('logs.title')}</h1>
            <Tabs value={source} onValueChange={(v) => void navigate(`/logs/${v}`, { replace: true })} className="min-h-0 flex-1 gap-5">
                <TabsList aria-label={t('logs.title')}>
                    <TabsTrigger value="app">{t('logs.tabs.app')}</TabsTrigger>
                    <TabsTrigger value="dna">{t('logs.tabs.dna')}</TabsTrigger>
                    <TabsTrigger value="ue4ss">{t('logs.tabs.ue4ss')}</TabsTrigger>
                </TabsList>
                {loader && !game ? (
                    <LogPanel>
                        <InsetMessage>{t('logs.noGame', { loader: loaderName })}</InsetMessage>
                    </LogPanel>
                ) : loader && game && loaderStatus(game, loader)?.state !== 'installed' ? (
                    <LogPanel>
                        <InsetMessage>{t('logs.noLoader', { game: game.name, loader: loaderName })}</InsetMessage>
                    </LogPanel>
                ) : (
                    <LogViewer key={`${source}:${gameId ?? ''}`} source={source} gameId={gameId} />
                )}
            </Tabs>
        </Page>
    );
}

function LogViewer({ source, gameId }: { source: LogSource; gameId: string | null }) {
    const { t } = useI18n();
    const args = source !== 'app' ? (gameId ? { source, gameId } : skipToken) : { source };
    const snapshot = useCommandQuery('logs.read', args, { placeholderData: (previous) => previous });
    const reveal = useCommandMutation('app.reveal');
    const [query, setQuery] = useState('');
    const [level, setLevel] = useState<LevelFilter>('all');
    const [follow, setFollow] = useState(true);
    const deferredQuery = useDeferredValue(query);

    // Live updates: main pushes logs.changed while watched; EventBridge refetches logs.read.
    useEffect(() => {
        const ref = gameId ? { source, gameId } : { source };
        call('logs.watch', ref).catch(() => undefined);
        return () => {
            call('logs.unwatch', ref).catch(() => undefined);
        };
    }, [source, gameId]);

    const parsed = useMemo(() => parseLog(snapshot.data?.text ?? ''), [snapshot.data?.text]);
    const visible = useMemo(() => filterLines(parsed.lines, deferredQuery, level), [parsed.lines, deferredQuery, level]);

    const copy = async () => {
        try {
            await navigator.clipboard.writeText(visible.map((l) => l.text).join('\n'));
            toast.success(t('logs.copied', { count: visible.length }));
        } catch {
            toast.error(t('common.copyFailed'));
        }
    };

    if (snapshot.isLoading)
        return (
            <LogPanel>
                <InsetMessage>
                    <span aria-busy>{t('common.loading')}</span>
                </InsetMessage>
            </LogPanel>
        );
    if (snapshot.isError)
        return (
            <LogPanel>
                <div className="umh-inset absolute inset-0 flex items-center justify-center">
                    <ErrorState error={snapshot.error} onRetry={() => void snapshot.refetch()} />
                </div>
            </LogPanel>
        );
    if (snapshot.data && !snapshot.data.exists)
        return (
            <LogPanel>
                <InsetMessage>
                    {source === 'app' ? (
                        <span>
                            <strong className="font-extrabold text-heading">{t('logs.notFoundApp')}</strong> {t('logs.notFoundAppHint')}
                        </span>
                    ) : (
                        <span>
                            <strong className="font-extrabold text-heading">{t('logs.notFound', { loader: t(`logs.loaders.${source}`) })}</strong>{' '}
                            {t('logs.notFoundHint', { loader: t(`logs.loaders.${source}`) })}
                        </span>
                    )}
                </InsetMessage>
            </LogPanel>
        );

    const total = parsed.lines.length;
    const followId = `logs-follow-${source}`;
    return (
        <LogPanel
            controls={
                <>
                    <SearchInput
                        size="sm"
                        value={query}
                        onValueChange={setQuery}
                        placeholder={t('logs.filter')}
                        aria-label={t('logs.filter')}
                        clearLabel={t('common.clear')}
                        containerClassName="w-60 max-w-full"
                    />
                    <SegTabs<LevelFilter>
                        aria-label={t('logs.levelLabel')}
                        size="sm"
                        className="w-[272px]"
                        value={level}
                        onValueChange={setLevel}
                        items={[
                            { value: 'all', label: t('logs.levels.all') },
                            { value: 'info', label: t('logs.levels.info') },
                            { value: 'warn', label: t('logs.levels.warn') },
                            { value: 'error', label: t('logs.levels.error') },
                        ]}
                    />
                    <div className="flex items-center gap-2.5">
                        <Switch id={followId} size="sm" checked={follow} onCheckedChange={setFollow} />
                        <label htmlFor={followId} className="cursor-pointer text-sm font-bold text-text">
                            {t('logs.follow')}
                        </label>
                    </div>
                    <div className="ml-auto flex items-center gap-3">
                        <BlockButton size="xs" tooltip={t('tips.logs.copy')} title={t('logs.copy')} onClick={() => void copy()} disabled={!visible.length} />
                        <BlockButton
                            size="xs"
                            tooltip={t('tips.logs.reveal')} title={t('logs.reveal')}
                            onClick={() => reveal.mutate({ target: source === 'app' ? { kind: 'appLog' } : { kind: source, gameId: gameId ?? '' } })}
                        />
                    </div>
                </>
            }
            footer={
                <>
                    <span className="selectable truncate font-mono" title={snapshot.data?.path ?? undefined}>
                        {snapshot.data?.path}
                    </span>
                    {snapshot.data?.truncated || parsed.dropped ? <span className="shrink-0">· {t('logs.truncated')}</span> : null}
                    <span className="ml-auto shrink-0 tabular">
                        {visible.length === total ? t('logs.lines', { count: total }) : t('logs.shown', { shown: visible.length, total })}
                    </span>
                </>
            }
        >
            <VirtualLog lines={visible} query={deferredQuery} follow={follow} onFollowChange={setFollow} emptyLabel={total ? t('logs.noMatches') : t('logs.empty')} />
        </LogPanel>
    );
}
