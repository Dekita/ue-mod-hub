/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/safe/PlainText.tsx
* 
* Renders untrusted text as plain text with optional line clamping and preserved line breaks.
* 
*/
import type { CSSProperties } from 'react';
import { cn } from '@/lib/cn';
import { stripBidiControls } from './entities';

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
