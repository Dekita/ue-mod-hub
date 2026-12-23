/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/ui/Surfaces.tsx
* 
* Panel, frame and inset surface components with the app's shared paddings and borders.
* 
*/
import { Slot } from 'radix-ui';
import type { ComponentProps, ReactNode } from 'react';
import { Fragment } from 'react';
import { cn } from '@/lib/cn';
import { appImageUrl } from '@/lib/safe-url';

interface SurfaceProps extends ComponentProps<'div'> {
    /** Render the child element with the surface styles (e.g. a <section> or <li>). */
    asChild?: boolean;
}

/** DESIGN.md › Sizes: the only panel paddings. */
const PANEL_PADDING = {
    /** Content brings its own spacing (an EmptyState, a list, an overflow-hidden table). */
    none: '',
    /** Around framed art or a dark well (Play hero, the log view). */
    frame: 'p-2.5',
    /** A one-line notice with a block button on the right. */
    row: 'py-3 pr-3 pl-5',
    /** Text, settings and forms. */
    md: 'p-5',
} as const;

export interface PanelProps extends SurfaceProps {
    padding?: keyof typeof PANEL_PADDING;
}

/** The chunky panel that floats on the art: 3px edge, 10px radius, inner highlight, soft shadow. */
export function Panel({ asChild, padding = 'none', className, ...rest }: PanelProps) {
    const Comp = asChild ? Slot.Root : 'div';
    return <Comp className={cn('umh-panel', PANEL_PADDING[padding], className)} {...rest} />;
}

/** The theme-tinted bar (bar colour, white bold text), e.g. "Select Active Game". */
export function Bar({ asChild, className, ...rest }: SurfaceProps) {
    const Comp = asChild ? Slot.Root : 'div';
    return <Comp className={cn('umh-bar flex items-center gap-[22px] py-2.5 pr-3 pl-[18px]', className)} {...rest} />;
}

/** A dark inset well: read-only values, field-like rows. */
export function Inset({ asChild, className, ...rest }: SurfaceProps) {
    const Comp = asChild ? Slot.Root : 'div';
    return <Comp className={cn('umh-inset', className)} {...rest} />;
}

export interface FrameProps extends ComponentProps<'img'> {
    /** Wrapper classes (size it here); the image always covers it. */
    frameClassName?: string;
}

/** A double-framed image (dark inner line, edge-coloured outer ring). A `src` the app may not load (see `appImageUrl`) leaves the frame empty. */
export function Frame({ className, frameClassName, alt = '', src, ...rest }: FrameProps) {
    const safe = typeof src === 'string' ? appImageUrl(src) : null;
    return (
        <span className={cn('umh-frame', frameClassName)}>
            {safe ? <img alt={alt} draggable={false} className={cn('block size-full object-cover', className)} {...rest} src={safe} /> : null}
        </span>
    );
}

/** Wraps any content (GameArt, a video…) in the same double frame. */
export function FrameBox({ className, ...rest }: ComponentProps<'div'>) {
    return <div className={cn('umh-frame', className)} {...rest} />;
}

export type FactPart = ReactNode | { em: ReactNode };

export interface FactsProps extends Omit<ComponentProps<'div'>, 'children'> {
    /** Parts joined by " · ". Use `{ em: '17 mods' }` for the emphasised (accent) bits. */
    parts: readonly (FactPart | null | false | undefined)[];
    /** md 14px (pages, panels, dialogs) · sm 13px (cards). */
    size?: 'sm' | 'md';
}

/**
 * The inline facts line: "**17 mods** ready to go · UE4SS v3.1.0-6 · **7 updates** waiting".
 * Each part can mix plain text and <em> (render your own <em> for emphasis inside a part).
 */
export function Facts({ parts, size = 'md', className, ...rest }: FactsProps) {
    const shown = parts.filter((p): p is FactPart => p !== null && p !== false && p !== undefined && p !== '');
    return (
        <div className={cn('umh-facts', size === 'sm' && 'umh-facts-sm', className)} {...rest}>
            {shown.map((part, i) => (
                <Fragment key={i}>
                    {i > 0 ? <span aria-hidden>{'  ·  '}</span> : null}
                    {isEm(part) ? <em>{part.em}</em> : part}
                </Fragment>
            ))}
        </div>
    );
}

function isEm(part: FactPart): part is { em: ReactNode } {
    return typeof part === 'object' && part !== null && !Array.isArray(part) && 'em' in part;
}

/**
 * Headings (DESIGN.md › Sizes): level 1 is the display title (Play, onboarding, empty pages:
 * 36px, 28px on narrow windows); PageHeader uses the 28px page title; level 2 the 20px section title.
 */
export function Heading({ level = 1, className, ...rest }: ComponentProps<'h1'> & { level?: 1 | 2 }) {
    const Tag = level === 1 ? 'h1' : 'h2';
    return <Tag className={cn(level === 1 ? 'umh-h1' : 'umh-h2', className)} {...rest} />;
}

/** The 3px divider used between rows and above dialog footers. */
export function Rule({ className, ...rest }: ComponentProps<'hr'>) {
    return <hr className={cn('m-0 border-0 border-t-3 border-edge', className)} {...rest} />;
}
