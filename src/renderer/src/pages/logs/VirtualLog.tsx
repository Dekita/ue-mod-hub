/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/logs/VirtualLog.tsx
* 
* Fixed-row-height virtual list of log lines that follows the newest line and highlights the filter text.
* 
*/
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { BlockButton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { useI18n } from '@/i18n';
import type { LogLine } from './log-lines';

const ROW = 20;
const OVERSCAN = 20;

// Level colouring is text colour only.
const LEVEL_CLASS = { debug: 'text-muted', info: 'text-text', warn: 'text-warning-ink', error: 'text-danger-ink' } as const;

/** Fixed-row-height virtual list: only the rows in view are in the DOM. */
export function VirtualLog({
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
    const { t } = useI18n();
    const ref = useRef<HTMLDivElement>(null);
    const [scrollTop, setScrollTop] = useState(0);
    const [height, setHeight] = useState(400);
    /** Where our own follow scroll left the view; a scroll event landing there is not the user's. */
    const ownScrollTop = useRef<number | null>(null);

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
        el.scrollTop = el.scrollHeight;
        // Already at the bottom, the browser fires no scroll event; a flag would then stay set and
        // swallow the user's next scroll. Comparing positions cannot go stale that way.
        ownScrollTop.current = el.scrollTop;
        setScrollTop(el.scrollTop);
    }, [lines, follow]);

    const onScroll = () => {
        const el = ref.current;
        if (!el) return;
        setScrollTop(el.scrollTop);
        const own = ownScrollTop.current;
        ownScrollTop.current = null;
        if (own !== null && Math.abs(el.scrollTop - own) < 1) return;
        const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < ROW * 2;
        if (atBottom !== follow) onFollowChange(atBottom);
    };

    const gutter = String(lines[lines.length - 1]?.n ?? 1).length;
    const start = Math.max(0, Math.floor(scrollTop / ROW) - OVERSCAN);
    const end = Math.min(lines.length, Math.ceil((scrollTop + height) / ROW) + OVERSCAN);
    const longest = useMemo(() => lines.reduce((max, l) => Math.max(max, l.text.length), 0), [lines]);
    // In `ch` of the log's own monospace font, so the width follows its size (and the text size setting).
    const width = `calc(${longest + gutter + 3}ch + 24px)`;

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
                                <span className="mr-4 shrink-0 text-right text-muted select-none" style={{ width: `${gutter}ch` }}>
                                    {line.n}
                                </span>
                                <Highlight text={line.text} query={query} />
                            </div>
                        ))}
                    </div>
                )}
            </div>
            {!follow && lines.length > 0 ? (
                <BlockButton size="xs" variant="primary" tooltip={t('tips.logs.jump')} title={t('logs.jumpToEnd')} className="absolute right-6 bottom-4" onClick={() => onFollowChange(true)} />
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
