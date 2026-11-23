import { useMemo } from 'react';
import { Eraser, FileArchive, FolderOpen, HardDrive, Settings2, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { CachedArchive, ManagedGame } from '@shared/types';
import { Badge, Button, Card, EmptyState, ErrorState, IconButton, Skeleton, confirm } from '@/components/ui';
import { PlainText } from '@/components/safe';
import { queryKeys, useCommandMutation, useCommandQuery } from '@/data';
import { cn } from '@/lib/cn';
import { formatBytes, formatDateTime, formatRelative } from '@/lib/format';
import { useI18n } from '@/i18n';
import { cacheSummary } from './cache-logic';

/** Downloaded archives: size, what uses them, delete one, clear the unused ones. */
export function CacheView({ game }: { game: ManagedGame }) {
    const { t, locale } = useI18n();
    const cache = useCommandQuery('mods.cacheList');
    const mods = useCommandQuery('mods.list', { gameId: game.id }).data;
    const names = useMemo(() => new Map((mods ?? []).map((m) => [m.key, m.name])), [mods]);
    const summary = useMemo(() => cacheSummary(cache.data ?? []), [cache.data]);
    const invalidate = [queryKeys.all('mods.cacheList'), queryKeys.all('mods.list')];
    const reveal = useCommandMutation('app.reveal');
    const clear = useCommandMutation('mods.cacheClearUnused', {
        invalidate,
        successToast: ({ freedBytes }) => t('mods.cache.cleared', { size: formatBytes(freedBytes, locale) }),
    });

    const onClear = async () => {
        const ok = await confirm({
            title: t('mods.cache.clearUnusedTitle', { count: summary.unused.length }),
            description: t('mods.cache.clearUnusedBody', { size: formatBytes(summary.unusedBytes, locale) }),
            body: (
                <ul className="flex max-h-40 flex-col gap-0.5 overflow-y-auto font-mono text-xs text-fg-muted">
                    {summary.unused.map((a) => (
                        <li key={a.id} className="truncate">
                            <PlainText text={a.fileName} />
                        </li>
                    ))}
                </ul>
            ),
            confirmLabel: t('mods.cache.clearUnused', { size: formatBytes(summary.unusedBytes, locale) }),
            tone: 'danger',
        });
        if (ok) clear.mutate();
    };

    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-end gap-3">
                <div className="min-w-[320px] flex-1">
                    <h2 className="text-base font-semibold">{t('mods.cache.title')}</h2>
                    <p className="mt-0.5 text-sm text-fg-muted">{t('mods.cache.description')}</p>
                </div>
                <Button variant="ghost" asChild>
                    <Link to="/settings/storage">
                        <Settings2 className="size-4" aria-hidden />
                        {t('mods.cache.settings')}
                    </Link>
                </Button>
                <Button icon={FolderOpen} onClick={() => reveal.mutate({ target: { kind: 'cache' } })}>
                    {t('mods.cache.openFolder')}
                </Button>
                <Button variant="danger" icon={Eraser} disabled={summary.unused.length === 0} loading={clear.isPending} onClick={() => void onClear()}>
                    {summary.unused.length ? t('mods.cache.clearUnused', { size: formatBytes(summary.unusedBytes, locale) }) : t('mods.cache.clearUnusedNone')}
                </Button>
            </div>

            {cache.isLoading ? (
                <div className="flex flex-col gap-2">
                    <Skeleton className="h-14 rounded-xl" />
                    <Skeleton className="h-14 rounded-xl" />
                    <Skeleton className="h-14 rounded-xl" />
                </div>
            ) : cache.isError ? (
                <ErrorState error={cache.error} onRetry={() => void cache.refetch()} retrying={cache.isFetching} />
            ) : summary.archives.length === 0 ? (
                <Card>
                    <EmptyState icon={HardDrive} title={t('mods.cache.empty')} description={t('mods.cache.emptyHint')} />
                </Card>
            ) : (
                <Card className="overflow-hidden">
                    <div className="flex items-center gap-3 border-b border-line bg-surface-0/40 px-4 py-2 text-xs text-fg-muted">
                        <span className="flex-1 tabular">{t('mods.cache.total', { count: summary.archives.length, size: formatBytes(summary.totalBytes, locale) })}</span>
                    </div>
                    <table className="w-full table-fixed text-sm">
                        <colgroup>
                            <col />
                            <col className="w-[30%]" />
                            <col className="w-24" />
                            <col className="w-32 max-[1100px]:w-0" />
                            <col className="w-12" />
                        </colgroup>
                        <thead className="sr-only">
                            <tr>
                                <th>{t('mods.cache.columns.file')}</th>
                                <th>{t('mods.cache.columns.usedBy')}</th>
                                <th>{t('mods.cache.columns.size')}</th>
                                <th>{t('mods.cache.columns.modified')}</th>
                                <th>{t('common.moreActions')}</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                            {summary.archives.map((archive) => (
                                <CacheRow key={archive.id} archive={archive} game={game} names={names} />
                            ))}
                        </tbody>
                    </table>
                </Card>
            )}
        </div>
    );
}

function CacheRow({ archive, game, names }: { archive: CachedArchive; game: ManagedGame; names: ReadonlyMap<string, string> }) {
    const { t, locale } = useI18n();
    const remove = useCommandMutation('mods.cacheDelete', {
        invalidate: [queryKeys.all('mods.cacheList'), queryKeys.all('mods.list')],
        successToast: t('mods.cache.deleted'),
    });
    const sameGame = archive.gameKey === null || archive.gameKey === game.gameKey;
    const users = archive.inUseBy.map((key) => (sameGame ? (names.get(key) ?? key) : key));

    const onDelete = async () => {
        const ok = await confirm({
            title: t('mods.cache.deleteTitle', { name: archive.fileName }),
            description: t('mods.cache.deleteBody'),
            body: archive.inUseBy.length ? <p className="text-sm text-warning-ink">{t('mods.cache.deleteInUse', { count: archive.inUseBy.length })}</p> : undefined,
            confirmLabel: t('mods.cache.delete'),
            tone: 'danger',
        });
        if (ok) remove.mutate({ archiveId: archive.id });
    };

    return (
        <tr className={cn('align-middle', remove.isPending && 'opacity-60')}>
            <td className="py-2.5 pr-3 pl-4">
                <div className="flex min-w-0 items-center gap-2.5">
                    <FileArchive className="size-4 shrink-0 text-fg-subtle" aria-hidden />
                    <PlainText text={archive.fileName} className="selectable min-w-0 truncate font-mono text-xs" />
                </div>
            </td>
            <td className="py-2.5 pr-3">
                {archive.inUseBy.length === 0 ? (
                    <Badge>{t('mods.cache.unused')}</Badge>
                ) : sameGame ? (
                    <PlainText text={users.join(', ')} lines={1} className="text-xs text-fg-muted" />
                ) : (
                    <Badge tone="secondary">{t('mods.cache.otherGame')}</Badge>
                )}
            </td>
            <td className="py-2.5 pr-3 text-right text-xs text-fg-muted tabular">{formatBytes(archive.sizeBytes, locale)}</td>
            <td className="truncate py-2.5 pr-3 text-xs text-fg-subtle max-[1100px]:hidden" title={formatDateTime(archive.modifiedAt, locale)}>
                {formatRelative(archive.modifiedAt, locale)}
            </td>
            <td className="py-2.5 pr-3 text-right">
                <IconButton icon={Trash2} variant="danger" size="sm" label={t('mods.cache.delete')} loading={remove.isPending} onClick={() => void onDelete()} />
            </td>
        </tr>
    );
}
