/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/ModCard.tsx
* 
* Renders a mod card with picture, summary, metadata and a colored status flag strip.
* 
*/
import type { ReactNode } from 'react';
import { ProgressBar, Skeleton } from '@/components/ui';
import { PlainText } from '@/components/safe';
import { cn } from '@/lib/cn';
import { ModArt } from './ModArt';

/** Colour of the strip along the card bottom. */
export type ModFlagTone = 'installed' | 'update' | 'off' | 'warn' | 'busy';

const FLAG_TONES: Record<ModFlagTone, string> = {
    // Light schemes: accent text on the dark accent ledge is too weak, so use the accent's own ink.
    installed: 'bg-acc-lo text-acc-text in-data-[scheme=light]:text-on-acc',
    update: 'bg-pri text-on-pri',
    off: 'bg-inset text-muted',
    warn: 'bg-inset text-warning-ink',
    busy: 'bg-pri text-on-pri',
};

export interface ModFlag {
    tone: ModFlagTone;
    label: ReactNode;
    /** 0..1 (or null for indeterminate) draws a thin meter under the label. */
    progress?: number | null;
    /** A control on the right of the strip (the installed card's Switch). Sits above the card's click target. */
    control?: ReactNode;
}

export interface ModCardProps {
    /** UNTRUSTED picture URL. */
    pictureUrl: string | null | undefined;
    /** UNTRUSTED name. */
    name: string;
    /** "by DekitaRPG" line (UNTRUSTED text). */
    by: string;
    /** UNTRUSTED summary (two lines). */
    summary: string | null | undefined;
    /** Muted line at the bottom of the body: "841K downloads · 13.6K endorsements". */
    meta: ReactNode;
    flag?: ModFlag | null;
    /** Dim the art (switched off / unavailable). */
    muted?: boolean;
    onOpen: () => void;
    /** Accessible name of the click target (defaults to the mod name). */
    openLabel?: string;
    /** Marks the open button (`data-mod-id`), so focus can come back to it after the details dialog. */
    modId?: number;
    className?: string;
}

/**
 * The mockup's mod card: framed art, name in the `name` colour, author, a two-line white summary,
 * a muted meta line and an optional flag strip for state. The whole card opens the mod.
 */
export function ModCard({ pictureUrl, name, by, summary, meta, flag, muted, onOpen, openLabel, modId, className }: ModCardProps) {
    return (
        <li
            className={cn(
                'umh-card group relative flex min-w-0 flex-col overflow-hidden transition-[filter,transform] duration-150 hover:brightness-110',
                'has-[[data-open]:focus-visible]:outline-3 has-[[data-open]:focus-visible]:outline-offset-3 has-[[data-open]:focus-visible]:outline-acc-text',
                '[contain-intrinsic-size:auto_290px] [content-visibility:auto]',
                className,
            )}
        >
            {/* Short windows: thinner art and no summary, so a whole row of cards fits under the Mods page controls. */}
            <div className="umh-card-art h-32 [@media(max-height:700px)]:h-9">
                <ModArt url={pictureUrl} muted={muted} className="size-full" />
            </div>
            <div className="umh-card-body">
                <h3 className="umh-h3 min-w-0 text-name">
                    <button
                        type="button"
                        data-open
                        data-mod-id={modId}
                        onClick={onOpen}
                        aria-label={openLabel}
                        className="text-left after:absolute after:inset-0 after:content-[''] focus-visible:outline-none"
                    >
                        <PlainText text={name} lines={2} />
                    </button>
                </h3>
                <PlainText as="p" text={by} lines={1} className="umh-card-meta" />
                {summary ? (
                    // A wrapper carries the hiding: the line clamp sets the text's own display inline.
                    <div className="[@media(max-height:700px)]:hidden">
                        <PlainText as="p" text={summary} lines={2} className="mt-1 text-[0.875rem] leading-[1.35] text-heading" />
                    </div>
                ) : null}
                <p className="umh-card-meta mt-auto pt-1.5 tabular">{meta}</p>
            </div>
            {flag ? (
                <div className={cn('relative flex min-h-[31px] items-center gap-3 border-t-3 border-edge px-3 py-1 text-sm font-bold', FLAG_TONES[flag.tone])}>
                    <div className="min-w-0 flex-1">
                        <p className="truncate tabular">{flag.label}</p>
                        {flag.progress !== undefined ? <ProgressBar value={flag.progress} size="xs" tone="accent" label={typeof flag.label === 'string' ? flag.label : name} className="mt-1 mb-0.5" /> : null}
                    </div>
                    {flag.control ? <div className="relative z-10 flex shrink-0 items-center">{flag.control}</div> : null}
                </div>
            ) : null}
        </li>
    );
}

/** The 4-up (3 under 1200px) grid the cards sit in. */
export function ModCardGrid({ className, children, ...rest }: { className?: string; children: ReactNode; 'aria-label'?: string; 'aria-busy'?: boolean }) {
    return (
        <ul className={cn('grid grid-cols-3 gap-[22px] min-[1200px]:grid-cols-4', className)} {...rest}>
            {children}
        </ul>
    );
}

/** Placeholder cards while a feed loads. */
export function ModCardSkeletons({ count = 8 }: { count?: number }) {
    return (
        <ModCardGrid aria-busy>
            {Array.from({ length: count }, (_, i) => (
                <li key={i} className="umh-card flex flex-col overflow-hidden" aria-hidden>
                    <Skeleton className="mx-1.5 mt-1.5 h-32 rounded-md" />
                    <div className="flex flex-col gap-2 px-3 pt-3 pb-4">
                        <Skeleton className="h-4 w-4/5 rounded" />
                        <Skeleton className="h-3 w-1/3 rounded" />
                        <Skeleton className="h-3 w-full rounded" />
                        <Skeleton className="h-3 w-2/3 rounded" />
                    </div>
                </li>
            ))}
        </ModCardGrid>
    );
}
