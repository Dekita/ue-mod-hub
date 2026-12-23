/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/logs/log-lines.ts
* 
* Parses raw log text into numbered, level-tagged lines with a hard cap so huge logs cannot freeze the
* UI.
* 
*/
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogLine {
    /** 1-based line number in the snapshot. */
    n: number;
    text: string;
    level: LogLevel;
}

/** Hard cap so a huge log can never freeze the UI. */
export const MAX_LINES = 50_000;
/** Very long lines are cut for display. */
const MAX_LINE_CHARS = 2_000;

const APP_LEVEL = /^\S+\s+(DEBUG|INFO|WARN|ERROR)\b/;

export function detectLevel(text: string): LogLevel {
    const app = APP_LEVEL.exec(text);
    if (app) return app[1]!.toLowerCase() as LogLevel;
    if (/\b(error|fatal|exception|failed)\b/i.test(text)) return 'error';
    if (/\bwarn(ing)?\b/i.test(text)) return 'warn';
    if (/\bdebug\b/i.test(text)) return 'debug';
    return 'info';
}

export function parseLog(text: string): { lines: LogLine[]; dropped: number } {
    const raw = text.length ? text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n') : [];
    const dropped = Math.max(0, raw.length - MAX_LINES);
    const kept = dropped ? raw.slice(dropped) : raw;
    return {
        dropped,
        lines: kept.map((line, i) => {
            const clipped = line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS)}…` : line;
            return { n: dropped + i + 1, text: clipped, level: detectLevel(line) };
        }),
    };
}

const RANK: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };

export type LevelFilter = 'all' | 'info' | 'warn' | 'error';

export function filterLines(lines: LogLine[], query: string, level: LevelFilter): LogLine[] {
    const q = query.trim().toLowerCase();
    const min = level === 'all' ? 0 : RANK[level];
    if (!q && min === 0) return lines;
    return lines.filter((line) => RANK[line.level] >= min && (!q || line.text.toLowerCase().includes(q)));
}
