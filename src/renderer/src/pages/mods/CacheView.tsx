import { useMemo } from 'react';
import type { CachedArchive, ManagedGame } from '@shared/types';
import { BlockNav } from '@/components/mods/BlockNav';
import { BlockButton, EmptyState, ErrorState, Facts, Heading, Panel, Skeleton, confirm } from '@/components/ui';
import { PlainText } from '@/components/safe';
import { queryKeys, useCommandMutation, useCommandQuery } from '@/data';
import { cn } from '@/lib/cn';
import { formatBytes, formatDateTime, formatRelative } from '@/lib/format';
import { useI18n } from '@/i18n';
import { cacheSummary } from './cache-logic';

/** "Downloaded": archives in the cache, their size, what uses them, delete one, clear the unused ones. */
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
                <ul className="flex max-h-40 flex-col gap-0.5 overflow-y-auto font-mono text-[0.8125rem] text-muted">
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
            <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
                <div className="min-w-[320px] flex-1">
                    <Heading level={2}>{t('mods.cache.title')}</Heading>
                    <p className="mt-0.5 text-muted">{t('mods.cache.description')}</p>
                </div>
            </div>
            <div className="grid grid-cols-3 gap-[22px] max-[1100px]:gap-3.5">
                <BlockButton size="sm" title={t('mods.cache.openFolder')} subtitle={t('mods.cache.openFolderSub')} onClick={() => reveal.mutate({ target: { kind: 'cache' } })} />
                <BlockNav to="/settings/storage" size="sm" title={t('mods.cache.settings')} subtitle={t('mods.cache.settingsSub')} />
                <BlockButton
                    size="sm"
                    variant="danger"
                    title={t('mods.cache.clearUnusedNone')}
                    subtitle={summary.unused.length ? t('mods.cache.clearUnusedSub', { size: formatBytes(summary.unusedBytes, locale) }) : t('mods.cache.nothingUnused')}
                    disabled={summary.unused.length === 0}
                    loading={clear.isPending}
                    onClick={() => void onClear()}
                />
            </div>

            {cache.isLoading ? (
                <Skeleton className="h-48 rounded-[10px]" />
            ) : cache.isError ? (
                <Panel>
                    <ErrorState error={cache.error} onRetry={() => void cache.refetch()} retrying={cache.isFetching} />
                </Panel>
            ) : summary.archives.length === 0 ? (
                <Panel>
                    <EmptyState title={t('mods.cache.empty')} description={t('mods.cache.emptyHint')} />
                </Panel>
            ) : (
                <Panel className="overflow-hidden">
                    <div className="border-b-3 border-edge px-5 py-3">
                        <Facts
                            parts={[
                                { em: t('mods.cache.total', { count: summary.archives.length, size: formatBytes(summary.totalBytes, locale) }) },
                                summary.unused.length ? t('mods.cache.unusedCount', { count: summary.unused.length, size: formatBytes(summary.unusedBytes, locale) }) : null,
                            ]}
                        />
                    </div>
                    <table className="w-full table-fixed border-collapse text-left">
                        <colgroup>
                            <col />
                            <col className="w-[28%]" />
                            <col className="w-24" />
                            <col className="w-32 max-[1100px]:w-0" />
                            <col className="w-[104px]" />
                        </colgroup>
                        <thead>
                            <tr className="border-b-3 border-edge font-bold text-heading">
                                <th className="py-2.5 pr-3 pl-5">{t('mods.cache.columns.file')}</th>
                                <th className="py-2.5 pr-3">{t('mods.cache.columns.usedBy')}</th>
                                <th className="py-2.5 pr-3 text-right">{t('mods.cache.columns.size')}</th>
                                <th className="py-2.5 pr-3 max-[1100px]:hidden">{t('mods.cache.columns.modified')}</th>
                                <th className="py-2.5 pr-5">
                                    <span className="sr-only">{t('mods.cache.delete')}</span>
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {summary.archives.map((archive) => (
                                <CacheRow key={archive.id} archive={archive} game={game} names={names} />
                            ))}
                        </tbody>
                    </table>
                </Panel>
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
        <tr className={cn('align-middle even:bg-card', remove.isPending && 'opacity-60')}>
            <td className="py-2 pr-3 pl-5">
                <PlainText text={archive.fileName} className="selectable block truncate font-mono text-[0.8125rem] text-text" />
            </td>
            <td className="py-2 pr-3 text-sm">
                {archive.inUseBy.length === 0 ? (
                    <span className="font-bold text-muted">{t('mods.cache.unused')}</span>
                ) : sameGame ? (
                    <PlainText text={users.join(', ')} lines={1} className="text-text" />
                ) : (
                    <span className="font-bold text-acc-text">{t('mods.cache.otherGame')}</span>
                )}
            </td>
            <td className="py-2 pr-3 text-right text-sm text-muted tabular">{formatBytes(archive.sizeBytes, locale)}</td>
            <td className="truncate py-2 pr-3 text-sm text-muted max-[1100px]:hidden" title={formatDateTime(archive.modifiedAt, locale)}>
                {formatRelative(archive.modifiedAt, locale)}
            </td>
            <td className="py-2 pr-5 text-right">
                <BlockButton size="xs" title={t('mods.cache.deleteShort')} aria-label={t('mods.cache.deleteNamed', { name: archive.fileName })} loading={remove.isPending} onClick={() => void onDelete()} />
            </td>
        </tr>
    );
}
