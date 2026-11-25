/**
 * The few hand-drawn icons the shell needs (inline SVG, no icon font). Decorative: always
 * aria-hidden; the control carrying them has the label.
 */
import { cn } from '@/lib/cn';

interface IconProps {
    className?: string;
}

/** Solid 8-tooth cog with a centre hole, like the original app's Font Awesome "cog". */
export function CogIcon({ className }: IconProps) {
    return (
        <svg viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd" className={cn('size-6', className)} aria-hidden>
            <path d="M9.35 3.82L9.85 0.96L14.15 0.96L14.65 3.82A8.6 8.6 0 0 1 15.91 4.34L18.29 2.67L21.33 5.71L19.66 8.09A8.6 8.6 0 0 1 20.18 9.35L23.04 9.85L23.04 14.15L20.18 14.65A8.6 8.6 0 0 1 19.66 15.91L21.33 18.29L18.29 21.33L15.91 19.66A8.6 8.6 0 0 1 14.65 20.18L14.15 23.04L9.85 23.04L9.35 20.18A8.6 8.6 0 0 1 8.09 19.66L5.71 21.33L2.67 18.29L4.34 15.91A8.6 8.6 0 0 1 3.82 14.65L0.96 14.15L0.96 9.85L3.82 9.35A8.6 8.6 0 0 1 4.34 8.09L2.67 5.71L5.71 2.67L8.09 4.34A8.6 8.6 0 0 1 9.35 3.82ZM15.5 12A3.5 3.5 0 1 0 8.5 12A3.5 3.5 0 1 0 15.5 12Z" />
        </svg>
    );
}

/** Discord's "Clyde" mark (from Simple Icons, CC0). */
export function DiscordIcon({ className }: IconProps) {
    return (
        <svg viewBox="0 0 24 24" fill="currentColor" className={cn('size-6', className)} aria-hidden>
            <path d="M20.317 4.37a19.79 19.79 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.865-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.74 19.74 0 0 0 3.677 4.37a.07.07 0 0 0-.032.028C.533 9.046-.32 13.58.099 18.058a.082.082 0 0 0 .031.056 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.1 13.1 0 0 1-1.872-.892.077.077 0 0 1-.008-.128c.126-.094.252-.192.372-.291a.074.074 0 0 1 .078-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.197.373.291a.077.077 0 0 1-.006.127 12.3 12.3 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.84 19.84 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03ZM8.02 15.331c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418Zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418Z" />
        </svg>
    );
}

/** The one ✕ (dialog close, dismiss, clear a field): square caps, heavy stroke, like the mockup. */
export function CrossIcon({ className }: IconProps) {
    return (
        <svg viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="square" className={cn('size-3.5', className)} aria-hidden>
            <path d="M2.5 2.5l9 9M11.5 2.5l-9 9" />
        </svg>
    );
}

export type WindowGlyph = 'minimize' | 'maximize' | 'restore' | 'close';

/** Window caption glyphs drawn on a 12px grid, like the native Windows ones but a touch bolder. */
export function WindowIcon({ glyph, className }: IconProps & { glyph: WindowGlyph }) {
    return (
        <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={1.4} shapeRendering="geometricPrecision" className={cn('size-3', className)} aria-hidden>
            {glyph === 'minimize' ? <path d="M1 6.5h10" /> : null}
            {glyph === 'maximize' ? <rect x="1.2" y="1.2" width="9.6" height="9.6" rx="1" /> : null}
            {glyph === 'restore' ? (
                <>
                    <rect x="1.2" y="3.4" width="7.4" height="7.4" rx="1" />
                    <path d="M3.4 3.4V2.2a1 1 0 0 1 1-1h5.4a1 1 0 0 1 1 1v5.4a1 1 0 0 1-1 1H8.6" />
                </>
            ) : null}
            {glyph === 'close' ? <path d="M1.5 1.5l9 9M10.5 1.5l-9 9" strokeLinecap="round" /> : null}
        </svg>
    );
}
