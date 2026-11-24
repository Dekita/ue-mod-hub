import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Search, X } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import type { LogSource } from '@shared/types';
import { BlockButton, ErrorState, IconButton, Input, Panel, SegTabs, Switch, Tabs, TabsList, TabsTrigger, toast } from '@/components/ui';
import { Page, PageHeader } from '@/components/shell/Page';
import { loaderStatus } from '@/components/game/modloaders';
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
        <Page className="h-full min-h-[520px] pb-6">
            <PageHeader title={t('logs.title')} description={t('logs.description')} />
            <Tabs value={source} onValueChange={(v) => navigate(`/logs/${v}`, { replace: true })} className="min-h-0 flex-1 gap-5">
                <TabsList aria-label={t('logs.title')}>
                    <TabsTrigger value="app">{t('logs.tabs.app')}</TabsTrigger>
                    <TabsTrigger value="ue4ss">{t('logs.tabs.ue4ss')}</TabsTrigger>
                </TabsList>
                {source === 'ue4ss' && !game ? (
                    <LogPanel>
                        <InsetMessage>{t('logs.noGame')}</InsetMessage>
                    </LogPanel>
                ) : source === 'ue4ss' && game && loaderStatus(game, 'ue4ss')?.state !== 'installed' ? (
                    <LogPanel>
                        <InsetMessage>{t('logs.noLoader', { game: game.name })}</InsetMessage>
                    </LogPanel>
                ) : (
                    <LogViewer key={`${source}:${gameId ?? ''}`} source={source} gameId={gameId} />
                )}
            </Tabs>
        </Page>
    );
}

/** The tall panel: an optional control row, the dark log well, an optional status line. */
function LogPanel({ controls, footer, children }: { controls?: ReactNode; footer?: ReactNode; children: ReactNode }) {
    return (
        <Panel className="flex min-h-[300px] flex-1 flex-col gap-3 p-3.5">
            {controls ? <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">{controls}</div> : null}
            <div className="relative min-h-[220px] flex-1">{children}</div>
            {footer ? <div className="flex items-center gap-3 px-1 text-xs text-muted">{footer}</div> : null}
        </Panel>
    );
}

/** Empty/missing-log states: one sentence in the well. */
function InsetMessage({ children }: { children: ReactNode }) {
    return <div className="umh-inset absolute inset-0 flex items-center justify-center px-6 text-center text-base text-muted">{children}</div>;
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
                    <span>
                        <strong className="font-extrabold text-heading">{t('logs.notFound')}</strong> {t('logs.notFoundHint')}
                    </span>
                </InsetMessage>
            </LogPanel>
        );

    const total = parsed.lines.length;
    const followId = `logs-follow-${source}`;
    return (
        <LogPanel
            controls={
                <>
                    <Input
                        size="sm"
                        icon={Search}
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder={t('logs.filter')}
                        aria-label={t('logs.filter')}
                        containerClassName="w-60 max-w-full"
                        trailing={query ? <IconButton icon={X} size="xs" label={t('common.clear')} tooltip={false} onClick={() => setQuery('')} /> : null}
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
                        <BlockButton size="xs" title={t('logs.copy')} onClick={() => void copy()} disabled={!visible.length} />
                        <BlockButton
                            size="xs"
                            title={t('logs.reveal')}
                            onClick={() => reveal.mutate({ target: source === 'app' ? { kind: 'appLog' } : { kind: 'ue4ss', gameId: gameId ?? '' } })}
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

// Level colouring is text colour only.
const LEVEL_CLASS = { debug: 'text-muted', info: 'text-text', warn: 'text-warning-ink', error: 'text-danger-ink' } as const;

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
        <>
            <div
                ref={ref}
                onScroll={onScroll}
                tabIndex={0}
                role="log"
                aria-live="off"
                aria-label={t('logs.title')}
                className="selectable umh-inset absolute inset-0 overflow-auto py-1.5 font-mono text-[13px] focus-visible:border-acc-text focus-visible:outline-none"
            >
                {lines.length === 0 ? (
                    <div className="flex h-full items-center justify-center px-6 text-center font-sans text-base text-muted">{emptyLabel}</div>
                ) : (
                    <div style={{ height: lines.length * ROW, minWidth: '100%', width }} className="relative">
                        {lines.slice(start, end).map((line, i) => (
                            <div
                                key={line.n}
                                className={cn('absolute right-0 left-0 flex px-3 whitespace-pre hover:bg-edge/50', LEVEL_CLASS[line.level])}
                                style={{ top: (start + i) * ROW, height: ROW, lineHeight: `${ROW}px` }}
                            >
                                <span className="mr-4 shrink-0 text-right text-muted/70 select-none" style={{ width: `${gutter}ch` }}>
                                    {line.n}
                                </span>
                                <Highlight text={line.text} query={query} />
                            </div>
                        ))}
                    </div>
                )}
            </div>
            {!follow && lines.length > 0 ? (
                <BlockButton size="xs" variant="primary" title={t('logs.jumpToEnd')} className="absolute right-6 bottom-4" onClick={() => onFollowChange(true)} />
            ) : null}
        </>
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
            <mark key={index} className="rounded-[3px] bg-acc text-on-acc">
                {text.slice(index, index + needle.length)}
            </mark>,
        );
        from = index + needle.length;
        index = lower.indexOf(needle, from);
    }
    parts.push(text.slice(from));
    return <span>{parts}</span>;
}
