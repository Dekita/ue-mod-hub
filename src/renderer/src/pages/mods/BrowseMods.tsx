/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/mods/BrowseMods.tsx
*
* Nexus mods as a grid of cards or as full-width rows, each with its badge (install progress, update,
* installed, switched off, unavailable, adult).
*
*/
import { memo, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, Ref } from 'react';
import type { NexusMod } from '@shared/types';
import { DownloadIcon, ThumbsUpIcon } from '@/components/ui';
import { PlainText } from '@/components/safe';
import type { InstallContext } from '@/components/mods/install-context';
import { ModArt } from '@/components/mods/ModArt';
import { ModCard, ModCardGrid } from '@/components/mods/ModCard';
import type { ModFlag } from '@/components/mods/ModCard';
import { useCommandQuery, useNexusModJob } from '@/data';
import { cn } from '@/lib/cn';
import { formatCompact, formatPercent, formatRelative } from '@/lib/format';
import { useI18n } from '@/i18n';
import { matchUpdates } from './installed-logic';

/**
 * Opens a mod's details dialog; `from` is the list entry, shown while the details load, and `list`
 * the mods around it in their order on screen (the dialog's previous / next).
 */
export type OpenMod = (modId: number, from?: NexusMod, list?: readonly NexusMod[]) => void;

/** Badge state of a mod in a list: install progress, update, installed, switched off, unavailable, adult. */
function useModFlag(ctx: InstallContext, mod: NexusMod, updateVersion: string | null): ModFlag | null {
    const { t, locale } = useI18n();
    // One card stands for the whole mod page, so an install of any of its files shows on it.
    const job = useNexusModJob(ctx.game.id, mod.modId);
    const installed = ctx.installed.get(mod.modId);
    const progress = typeof job?.progress === 'number' ? job.progress : null;
    if (job) return { tone: 'busy', label: progress !== null ? t('mods.card.installingPercent', { percent: formatPercent(progress, locale) }) : t('mods.card.installing'), progress };
    if (updateVersion) return { tone: 'update', label: t('mods.card.update', { version: updateVersion }) };
    if (installed && !installed.enabled) return { tone: 'off', label: t('mods.card.off') };
    if (installed) return { tone: 'installed', label: installed.version ? t('mods.card.installedVersion', { version: installed.version }) : t('mods.card.installed') };
    if (!mod.available) return { tone: 'off', label: t('mods.card.unavailable') };
    if (mod.adult) return { tone: 'off', label: t('mods.card.adult') };
    return null;
}

/** Update versions of installed mods, from an update check the user already ran (never starts one). */
function useUpdates(ctx: InstallContext) {
    const checked = useCommandQuery('mods.checkUpdates', { gameId: ctx.game.id }, { enabled: false }).data;
    return useMemo(() => matchUpdates([...ctx.installed.values()], checked), [ctx.installed, checked]);
}

function updateFor(ctx: InstallContext, updates: ReturnType<typeof useUpdates>, modId: number): string | null {
    const key = ctx.installed.get(modId)?.key;
    return (key ? updates.get(key)?.latestVersion : null) ?? null;
}

export function ModGrid({ ctx, mods, onOpen, dimmed }: { ctx: InstallContext; mods: NexusMod[]; onOpen: OpenMod; dimmed?: boolean }) {
    const updates = useUpdates(ctx);
    return (
        <ModCardGrid className={cn('transition-opacity duration-150', dimmed && 'opacity-60')} aria-busy={dimmed || undefined}>
            {mods.map((mod) => (
                <BrowseCard key={mod.modId} ctx={ctx} mod={mod} updateVersion={updateFor(ctx, updates, mod.modId)} onOpen={onOpen} />
            ))}
        </ModCardGrid>
    );
}

interface BrowseCardProps {
    ctx: InstallContext;
    mod: NexusMod;
    updateVersion: string | null;
    onOpen: OpenMod;
}

const BrowseCard = memo(function BrowseCard({ ctx, mod, updateVersion, onOpen }: BrowseCardProps) {
    const { t, locale } = useI18n();
    const flag = useModFlag(ctx, mod, updateVersion);
    return (
        <ModCard
            pictureUrl={mod.thumbnailUrl ?? mod.pictureUrl}
            name={mod.name}
            by={mod.author || mod.uploaderName}
            summary={mod.summary}
            meta={t('mods.card.meta', { downloads: formatCompact(mod.downloads, locale), endorsements: formatCompact(mod.endorsements, locale) })}
            flag={flag}
            muted={!mod.available}
            modId={mod.modId}
            onOpen={() => onOpen(mod.modId, mod)}
        />
    );
});

// ───────────────────────────── list ─────────────────────────────

/**
 * Full-width rows. Each opens the details dialog (which then steps through the list with ← / →);
 * Up / Down / Home / End move between rows, and Tab reaches only the row last moved to.
 */
export function ModList({ ctx, mods, onOpen, dimmed }: { ctx: InstallContext; mods: NexusMod[]; onOpen: OpenMod; dimmed?: boolean }) {
    const { t } = useI18n();
    const updates = useUpdates(ctx);
    const rows = useRef(new Map<number, HTMLButtonElement>());
    const [focused, setFocused] = useState<number | null>(null);
    const focusedId = focused !== null && mods.some((m) => m.modId === focused) ? focused : (mods[0]?.modId ?? null);

    const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
        const at = mods.findIndex((m) => m.modId === focusedId);
        const target = { ArrowUp: at - 1, ArrowDown: at + 1, Home: 0, End: mods.length - 1 }[event.key];
        const next = target === undefined ? undefined : mods[target];
        if (!next) return;
        event.preventDefault();
        setFocused(next.modId);
        rows.current.get(next.modId)?.focus();
    };

    return (
        <ul aria-label={t('mods.browse.listLabel')} aria-busy={dimmed || undefined} className={cn('flex flex-col gap-2.5 transition-opacity duration-150', dimmed && 'opacity-60')} onKeyDown={onKeyDown}>
            {mods.map((mod) => (
                <ModRow
                    key={mod.modId}
                    ref={(node) => {
                        if (node) rows.current.set(mod.modId, node);
                        else rows.current.delete(mod.modId);
                    }}
                    ctx={ctx}
                    mod={mod}
                    tabbable={mod.modId === focusedId}
                    updateVersion={updateFor(ctx, updates, mod.modId)}
                    onOpen={onOpen}
                    onFocus={setFocused}
                />
            ))}
        </ul>
    );
}

interface ModRowProps {
    ctx: InstallContext;
    mod: NexusMod;
    /** The row Tab reaches (roving tab stop). */
    tabbable: boolean;
    updateVersion: string | null;
    onOpen: OpenMod;
    onFocus: (modId: number) => void;
    ref?: Ref<HTMLButtonElement>;
}

/** One row: picture, name, author and category, a one-line summary; counts, age and its flag on the right. */
const ModRow = memo(function ModRow({ ctx, mod, tabbable, updateVersion, onOpen, onFocus, ref }: ModRowProps) {
    const { t, locale } = useI18n();
    const flag = useModFlag(ctx, mod, updateVersion);
    const tone = flag ? { installed: 'text-acc-text', update: 'text-pri-hi', off: 'text-muted', warn: 'text-warning-ink', busy: 'text-pri-hi' }[flag.tone] : '';
    const by = mod.author || mod.uploaderName;
    return (
        <li className="[contain-intrinsic-size:auto_88px] [content-visibility:auto]">
            <button
                ref={ref}
                type="button"
                data-mod-id={mod.modId}
                tabIndex={tabbable ? 0 : -1}
                onClick={() => onOpen(mod.modId, mod)}
                onFocus={() => onFocus(mod.modId)}
                className="umh-card flex w-full min-w-0 items-center gap-4 p-1.5 pr-4 text-left transition-[filter] duration-150 hover:brightness-110"
            >
                <ModArt url={mod.thumbnailUrl ?? mod.pictureUrl} muted={!mod.available} className="aspect-video w-[clamp(112px,16%,152px)] shrink-0 rounded-md" />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5 py-0.5">
                    <span className="umh-h3 min-w-0 text-name">
                        <PlainText text={mod.name} lines={1} />
                    </span>
                    <PlainText as="span" text={[by, mod.category].filter(Boolean).join('  ·  ')} lines={1} className="umh-card-meta" />
                    {mod.summary ? <PlainText as="span" text={mod.summary} lines={1} className="text-sm leading-[1.35] text-text" /> : null}
                </span>
                <span className="flex max-w-[34%] shrink-0 flex-col items-end gap-0.5 text-right whitespace-nowrap">
                    {flag ? <span className={cn('max-w-full truncate text-sm font-bold tabular', tone)}>{flag.label}</span> : null}
                    <span className="umh-card-meta flex items-center gap-3 tabular">
                        <span className="inline-flex items-center gap-1">
                            <DownloadIcon aria-hidden className="size-3.5" />
                            {formatCompact(mod.downloads, locale)}
                            <span className="sr-only"> {t('mods.details.downloadsWord')}</span>
                        </span>
                        <span className="inline-flex items-center gap-1">
                            <ThumbsUpIcon aria-hidden className="size-3.5" />
                            {formatCompact(mod.endorsements, locale)}
                            <span className="sr-only"> {t('mods.details.endorsementsWord')}</span>
                        </span>
                    </span>
                    {mod.updatedAt ? <span className="umh-card-meta">{t('mods.details.updatedAgo', { time: formatRelative(mod.updatedAt, locale) })}</span> : null}
                </span>
            </button>
        </li>
    );
});
