/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/ArchiveContents.tsx
* 
* Lists the contents of a local archive as a folder tree, with where each install rule places files and what is skipped.
* 
*/
import { useMemo } from 'react';
import { placementGroups } from '@shared/placement-groups';
import type { ArchiveEntry, LocalArchivePreview } from '@shared/types';
import { Inset } from '@/components/ui';
import { PlainText } from '@/components/safe';
import { cn } from '@/lib/cn';
import { formatBytes } from '@/lib/format';
import { useI18n } from '@/i18n';
import { archiveRows, archiveTotals } from './archive-tree';
import { ruleLabel } from './rule-labels';

const MAX_ROWS = 400;

/** Folder tree of the archive with skipped files marked and their reasons listed. */
export function ArchiveContents({ preview }: { preview: LocalArchivePreview }) {
    const { t, locale } = useI18n();
    const totals = archiveTotals(preview.entries);
    const installable = totals.files - preview.skipped.length;
    return (
        <div className="flex flex-col gap-2">
            <div className="flex items-baseline justify-between gap-3">
                <span className="font-bold text-heading">{t('mods.local.contents')}</span>
                <span className="text-sm text-muted tabular">{t('mods.local.entries', { count: totals.files, size: formatBytes(totals.bytes, locale) })}</span>
            </div>
            <ArchiveTree entries={preview.entries} skipped={preview.skipped} label={t('mods.local.contents')} />
            <Placement placed={preview.placed} />
            {preview.skipped.length ? (
                <div className="flex flex-col gap-1" data-testid="skipped">
                    <p className="font-bold text-warning-ink">{t('mods.local.skipped', { count: preview.skipped.length })}</p>
                    <ul className="flex flex-col gap-0.5 text-sm">
                        {preview.skipped.slice(0, 50).map((s) => (
                            <li key={s.path} className="flex gap-2">
                                <PlainText text={s.path} className="selectable min-w-0 truncate font-mono text-text" />
                                <span className="shrink-0 text-muted">·</span>
                                <PlainText text={s.reason} className="min-w-0 text-muted" />
                            </li>
                        ))}
                        {preview.skipped.length > 50 ? <li className="text-muted">{t('mods.local.more', { count: preview.skipped.length - 50 })}</li> : null}
                    </ul>
                </div>
            ) : null}
            {installable <= 0 ? (
                <p role="alert" className="font-bold text-danger-ink">
                    {t('mods.local.nothingToInstall')}
                </p>
            ) : null}
        </div>
    );
}

/** The archive's folders and files as an indented list (folders first), skipped files struck through. */
export function ArchiveTree({ entries, skipped = [], label, className }: { entries: readonly ArchiveEntry[]; skipped?: readonly { path: string; reason: string }[]; label: string; className?: string }) {
    const { t, locale } = useI18n();
    const rows = useMemo(() => archiveRows(entries, skipped), [entries, skipped]);
    const visible = rows.slice(0, MAX_ROWS);
    return (
        <Inset asChild>
            <ul className={cn('selectable max-h-56 overflow-y-auto py-1.5 font-mono text-[0.8125rem]', className)} data-testid="archive-tree" aria-label={label}>
                {visible.map((row) => (
                    <li
                        key={row.path}
                        className={cn('flex items-center gap-1.5 py-0.5 pr-3.5', row.skipped ? 'text-warning-ink' : row.isDirectory ? 'font-bold text-heading' : 'text-muted')}
                        style={{ paddingLeft: 14 + row.depth * 18 }}
                        data-skipped={row.skipped ? 'true' : undefined}
                    >
                        <PlainText text={row.isDirectory ? `${row.name}/` : row.name} className={cn('min-w-0 truncate', row.skipped && 'line-through')} />
                        {row.skipped ? <span className="shrink-0 font-sans text-xs font-bold">{t('mods.local.skippedBadge')}</span> : null}
                        {!row.isDirectory ? <span className="ml-auto shrink-0 pl-3 tabular">{formatBytes(row.sizeBytes, locale)}</span> : null}
                    </li>
                ))}
                {rows.length > MAX_ROWS ? <li className="px-3.5 py-1 font-sans text-muted">{t('mods.local.more', { count: rows.length - MAX_ROWS })}</li> : null}
            </ul>
        </Inset>
    );
}

/** One line per install rule: how many files it placed and the folder they go into. */
function Placement({ placed }: { placed: LocalArchivePreview['placed'] }) {
    const { t } = useI18n();
    const groups = useMemo(() => placementGroups(placed), [placed]);
    if (groups.length === 0) return null;
    return (
        <div className="flex flex-col gap-1" data-testid="placement">
            <p className="font-bold text-heading">{t('mods.local.placement')}</p>
            <ul className="flex flex-col gap-0.5 text-sm">
                {groups.map((g) => (
                    <li key={g.rule} className="flex flex-wrap items-baseline gap-x-2" title={g.rule}>
                        <span className="text-text">{ruleLabel(t, g.rule)}</span>
                        <span className="text-muted tabular">· {t('mods.local.placementGroup', { count: g.count })} →</span>
                        <PlainText text={g.folder || t('mods.local.gameFolder')} className="selectable min-w-0 truncate font-mono text-xs text-muted" />
                    </li>
                ))}
            </ul>
        </div>
    );
}
