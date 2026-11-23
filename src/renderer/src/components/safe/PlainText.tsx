import type { CSSProperties } from 'react';
import { cn } from '@/lib/cn';

export interface PlainTextProps {
    /** UNTRUSTED plain text (server names, descriptions, file names…). */
    text: string | null | undefined;
    /** Clamp to this many lines with an ellipsis. */
    lines?: number;
    /** Keep line breaks. */
    preserveLines?: boolean;
    className?: string;
    as?: 'span' | 'p' | 'div';
}

/** Bidi overrides/isolates can make text read differently from what it is ("exe.txt" tricks). */
function stripBidiControls(text: string): string {
    let out = '';
    for (const ch of text) {
        const c = ch.codePointAt(0) ?? 0;
        if ((c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069) || c === 0x200e || c === 0x200f) continue;
        out += ch;
    }
    return out;
}

/** Renders an untrusted string as text only, with optional line clamping. */
export function PlainText({ text, lines, preserveLines, className, as: Tag = 'span' }: PlainTextProps) {
    const value = stripBidiControls(text ?? '');
    const style: CSSProperties | undefined = lines
        ? { display: '-webkit-box', WebkitLineClamp: lines, WebkitBoxOrient: 'vertical', overflow: 'hidden' }
        : undefined;
    return (
        <Tag className={cn(preserveLines && 'whitespace-pre-line', 'break-words', className)} style={style} dir="auto">
            {value}
        </Tag>
    );
}
