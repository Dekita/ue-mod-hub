import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ArrowDownToLine, Copy, FileWarning, FolderOpen, Search, X } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import type { LogSource } from '@shared/types';
import { Button, EmptyState, ErrorState, IconButton, Input, Select, Skeleton, Switch, Tabs, TabsList, TabsTrigger, toast } from '@/components/ui';
import { Page, PageHeader } from '@/components/shell/Page';
import { skipToken, useActiveGame, useCommandMutation, useCommandQuery } from '@/data';
import { call } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useT } from '@/i18n';
import { filterLines, parseLog } from './log-lines';
import type { LevelFilter, LogLine } from './log-lines';

const ROW = 20;
const OVERSCAN = 20;
const CHAR_PX = 7.3;

export function LogsPage() {
    const t = useT();
    const navigate = useNavigate();
    const params = useParams();
    const source: LogSource = params.source === 'ue4ss' ? 'ue4ss' : 'app';
    const { game } = useActiveGame();
    const gameId = source === 'ue4ss' ? (game?.id ?? null) : null;

    return (
        <Page width="wide" className="flex h-full flex-col pb-5">
            <Tabs value={source} onValueChange={(v) => navigate(`/logs/${v}`, { replace: true })} className="min-h-0 flex-1">
                <PageHeader title={t('logs.title')} description={t('logs.description')} className="mb-3">
                    <TabsList>
                        <TabsTrigger value="app">{t('logs.tabs.app')}</TabsTrigger>
                        <TabsTrigger value="ue4ss">{t('logs.tabs.ue4ss')}</TabsTrigger>
                    </TabsList>
                </PageHeader>
                {source === 'ue4ss' && !game ? (
                    <EmptyState icon={FileWarning} title={t('logs.noGame')} />
                ) : source === 'ue4ss' && game && game.modloader.state !== 'installed' ? (
                    <EmptyState icon={FileWarning} title={t('logs.noLoader', { game: game.name })} />
                ) : (
                    <LogViewer key={`${source}:${gameId ?? ''}`} source={source} gameId={gameId} />
                )}
            </Tabs>
        </Page>
    );
}

function LogViewer({ source, gameId }: { source: LogSource; gameId: string | null }) {
    const t = useT();
    const args = source === 'ue4ss' ? (gameId ? { source, gameId } : skipToken) : { source };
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

    if (snapshot.isLoading) return <Skeleton className="min-h-[300px] flex-1 rounded-xl" />;
    if (snapshot.isError) return <ErrorState error={snapshot.error} onRetry={() => void snapshot.refetch()} />;
    if (snapshot.data && !snapshot.data.exists) return <EmptyState icon={FileWarning} title={t('logs.notFound')} description={t('logs.notFoundHint')} />;

    const total = parsed.lines.length;
    return (
        <div className="flex min-h-0 flex-1 flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
                <Input
                    icon={Search}
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={t('logs.filter')}
                    aria-label={t('logs.filter')}
                    containerClassName="w-64"
                    trailing={query ? <IconButton icon={X} size="xs" label={t('common.clear')} tooltip={false} onClick={() => setQuery('')} /> : null}
                />
                <Select<LevelFilter>
                    aria-label={t('logs.levels.all')}
                    className="w-36"
                    value={level}
                    onValueChange={setLevel}
                    options={[
                        { value: 'all', label: t('logs.levels.all') },
                        { value: 'info', label: t('logs.levels.info') },
                        { value: 'warn', label: t('logs.levels.warn') },
                        { value: 'error', label: t('logs.levels.error') },
                    ]}
                />
                <label className="ml-1 flex items-center gap-2 text-sm text-fg-muted">
                    <Switch size="sm" checked={follow} onCheckedChange={setFollow} />
                    {t('logs.follow')}
                </label>
                <div className="ml-auto flex items-center gap-1">
                    <Button size="sm" variant="ghost" icon={Copy} onClick={() => void copy()} disabled={!visible.length}>
                        {t('logs.copy')}
                    </Button>
                    <Button
                        size="sm"
                        variant="ghost"
                        icon={FolderOpen}
                        onClick={() => reveal.mutate({ target: source === 'app' ? { kind: 'appLog' } : { kind: 'ue4ss', gameId: gameId ?? '' } })}
                    >
                        {t('logs.reveal')}
                    </Button>
                </div>
            </div>
            <VirtualLog lines={visible} query={deferredQuery} follow={follow} onFollowChange={setFollow} emptyLabel={total ? t('logs.noMatches') : t('logs.empty')} />
            <div className="flex items-center gap-3 text-2xs text-fg-subtle">
                <span className="selectable truncate font-mono" title={snapshot.data?.path ?? undefined}>
                    {snapshot.data?.path}
                </span>
                {snapshot.data?.truncated || parsed.dropped ? <span className="shrink-0">· {t('logs.truncated')}</span> : null}
                <span className="ml-auto shrink-0 tabular">
                    {visible.length === total ? t('logs.lines', { count: total }) : t('logs.shown', { shown: visible.length, total })}
                </span>
            </div>
        </div>
    );
}

const LEVEL_CLASS = { debug: 'text-fg-subtle', info: 'text-fg', warn: 'text-warning-ink', error: 'text-danger-ink' } as const;

/** Fixed-row-height virtual list: only the rows in view are in the DOM. */
function VirtualLog({
    lines,
    query,
    follow,
    onFollowChange,
    emptyLabel,
}: {
    lines: LogLine[];
    query: string;
    follow: boolean;
    onFollowChange: (follow: boolean) => void;
    emptyLabel: string;
}) {
    const t = useT();
    const ref = useRef<HTMLDivElement>(null);
    const [scrollTop, setScrollTop] = useState(0);
    const [height, setHeight] = useState(400);
    const programmatic = useRef(false);

    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;
        const observer = new ResizeObserver(() => setHeight(el.clientHeight));
        observer.observe(el);
        setHeight(el.clientHeight);
        return () => observer.disconnect();
    }, []);

    // Keep the newest line in view while following.
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el || !follow) return;
        programmatic.current = true;
        el.scrollTop = el.scrollHeight;
        setScrollTop(el.scrollTop);
    }, [lines, follow]);

    const onScroll = () => {
        const el = ref.current;
        if (!el) return;
        setScrollTop(el.scrollTop);
        if (programmatic.current) {
            programmatic.current = false;
            return;
        }
        const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < ROW * 2;
        if (atBottom !== follow) onFollowChange(atBottom);
    };

    const gutter = String(lines[lines.length - 1]?.n ?? 1).length;
    const start = Math.max(0, Math.floor(scrollTop / ROW) - OVERSCAN);
    const end = Math.min(lines.length, Math.ceil((scrollTop + height) / ROW) + OVERSCAN);
    const longest = useMemo(() => lines.reduce((max, l) => Math.max(max, l.text.length), 0), [lines]);
    const width = (longest + gutter + 3) * CHAR_PX + 24;

    return (
        <div className="relative min-h-[240px] flex-1">
            <div
                ref={ref}
                onScroll={onScroll}
                tabIndex={0}
                role="log"
                aria-live="off"
                aria-label={t('logs.title')}
                className="selectable absolute inset-0 overflow-auto rounded-xl border border-line bg-surface-0/80 font-mono text-xs focus-visible:outline-2 focus-visible:outline-focus"
            >
                {lines.length === 0 ? (
                    <div className="flex h-full items-center justify-center font-sans text-sm text-fg-muted">{emptyLabel}</div>
                ) : (
                    <div style={{ height: lines.length * ROW, minWidth: '100%', width }} className="relative">
                        {lines.slice(start, end).map((line, i) => (
                            <div
                                key={line.n}
                                className={cn('absolute right-0 left-0 flex px-3 whitespace-pre hover:bg-surface-2/60', LEVEL_CLASS[line.level])}
                                style={{ top: (start + i) * ROW, height: ROW, lineHeight: `${ROW}px` }}
                            >
                                <span className="mr-3 shrink-0 text-right text-fg-subtle select-none" style={{ width: `${gutter}ch` }}>
                                    {line.n}
                                </span>
                                <Highlight text={line.text} query={query} />
                            </div>
                        ))}
                    </div>
                )}
            </div>
            {!follow && lines.length > 0 ? (
                <Button size="sm" variant="primary" icon={ArrowDownToLine} className="absolute right-4 bottom-3 shadow-lg" onClick={() => onFollowChange(true)}>
                    {t('logs.jumpToEnd')}
                </Button>
            ) : null}
        </div>
    );
}

function Highlight({ text, query }: { text: string; query: string }) {
    const q = query.trim();
    if (!q) return <span>{text}</span>;
    const lower = text.toLowerCase();
    const needle = q.toLowerCase();
    const parts: ReactNode[] = [];
    let from = 0;
    let index = lower.indexOf(needle);
    while (index !== -1 && parts.length < 200) {
        if (index > from) parts.push(text.slice(from, index));
        parts.push(
            <mark key={index} className="rounded-sm bg-warning/40 text-fg">
                {text.slice(index, index + needle.length)}
            </mark>,
        );
        from = index + needle.length;
        index = lower.indexOf(needle, from);
    }
    parts.push(text.slice(from));
    return <span>{parts}</span>;
}
