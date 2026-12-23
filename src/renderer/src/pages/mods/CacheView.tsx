/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/mods/CacheView.tsx
* 
* Renders the Downloaded tab: cached archives grouped by game (the active game first; its mod loader
* files after its mods), their sizes and what uses them, with delete and clear-unused actions for
* everything or one game.
* 
*/
import { useMemo } from 'react';
import type { CachedArchive, ManagedGame } from '@shared/types';
import { Badge, BlockButton, BlockLink, EmptyState, ErrorState, Facts, Heading, Panel, Skeleton, confirm } from '@/components/ui';
import { loaderShort } from '@/components/game/modloaders';
import { PlainText } from '@/components/safe';
import { queryKeys, useCommandMutation, useCommandQuery, useGameCatalog } from '@/data';
import { cn } from '@/lib/cn';
import { formatBytes, formatDateTime, formatRelative } from '@/lib/format';
import { useI18n } from '@/i18n';
import { cacheGroups, cacheSummary } from './cache-logic';
import type { CacheGroup } from './cache-logic';

/** "Downloaded": archives in the cache, their size, what uses them, delete one, clear the unused ones. */
export function CacheView({ game }: { game: ManagedGame }) {
    const { t, locale } = useI18n();
    const cache = useCommandQuery('mods.cacheList');
    const mods = useCommandQuery('mods.list', { gameId: game.id }).data;
    const names = useMemo(() => new Map((mods ?? []).map((m) => [m.key, m.name])), [mods]);
    const summary = useMemo(() => cacheSummary(cache.data ?? []), [cache.data]);
    const catalog = useGameCatalog().data;
    const nameOf = useMemo(() => {
        const names = new Map((catalog ?? []).map((d) => [d.key, d.name]));
        return (key: string): string => names.get(key) ?? key;
    }, [catalog]);
    const groups = useMemo(() => cacheGroups(cache.data ?? [], game.gameKey, nameOf), [cache.data, game.gameKey, nameOf]);
    const invalidate = [queryKeys.all('mods.cacheList'), queryKeys.all('mods.list')];
    const reveal = useCommandMutation('app.reveal');
    const clear = useCommandMutation('mods.cacheClearUnused', {
        invalidate,
        successToast: ({ freedBytes }) => t('mods.cache.cleared', { size: formatBytes(freedBytes, locale) }),
    });

    /** Every game's unused downloads, or one game's (`group`). */
    const onClear = async (group?: CacheGroup) => {
        const target = group ?? summary;
        const ok = await confirm({
            title: group?.gameKey ? t('mods.cache.clearGameTitle', { count: target.unused.length, game: nameOf(group.gameKey) }) : t('mods.cache.clearUnusedTitle', { count: target.unused.length }),
            description: t('mods.cache.clearUnusedBody', { size: formatBytes(target.unusedBytes, locale) }),
            body: (
                <ul className="flex max-h-40 flex-col gap-0.5 overflow-y-auto font-mono text-[0.8125rem] text-muted">
                    {target.unused.map((a) => (
                        <li key={a.id} className="truncate">
                            <PlainText text={a.fileName} />
                        </li>
                    ))}
                </ul>
            ),
            confirmLabel: t('mods.cache.clearUnused', { size: formatBytes(target.unusedBytes, locale) }),
            tone: 'danger',
        });
        if (ok) clear.mutate(group?.gameKey ? { gameKey: group.gameKey } : undefined);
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
                <BlockButton size="md" tooltip={t('tips.mods.cacheFolder')} title={t('mods.cache.openFolder')} subtitle={t('mods.cache.openFolderSub')} onClick={() => reveal.mutate({ target: { kind: 'cache' } })} />
                <BlockLink to="/settings/app" size="md" tooltip={t('tips.mods.cacheSettings')} title={t('mods.cache.settings')} subtitle={t('mods.cache.settingsSub')} />
                <BlockButton
                    size="md"
                    variant="dangerOutline"
                    tooltip={t('tips.mods.clearUnused')} title={t('mods.cache.clearUnusedNone')}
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
                        {groups.map((group) => (
                            <tbody key={group.gameKey ?? '-'} data-cache-game={group.gameKey ?? ''}>
                                <tr className="border-y-3 border-edge bg-inset">
                                    <th colSpan={5} scope="rowgroup" className="py-2 pr-5 pl-5 text-left font-normal">
                                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                                            <span className="font-bold text-heading">{group.gameKey ? nameOf(group.gameKey) : t('mods.cache.noGame')}</span>
                                            <Facts
                                                className="min-w-0 flex-1 text-sm"
                                                parts={[
                                                    t('mods.cache.total', { count: group.archives.length, size: formatBytes(group.totalBytes, locale) }),
                                                    group.unused.length ? t('mods.cache.unusedCount', { count: group.unused.length, size: formatBytes(group.unusedBytes, locale) }) : null,
                                                ]}
                                            />
                                            {group.unused.length && group.gameKey ? (
                                                <BlockButton
                                                    size="xs"
                                                    variant="dangerOutline"
                                                    tooltip={t('tips.mods.clearGameUnused')}
                                                    title={t('mods.cache.clearGame')}
                                                    loading={clear.isPending && clear.variables?.gameKey === group.gameKey}
                                                    onClick={() => void onClear(group)}
                                                />
                                            ) : null}
                                        </div>
                                    </th>
                                </tr>
                                {group.archives.map((archive) => (
                                    <CacheRow key={archive.id} archive={archive} game={game} names={names} />
                                ))}
                            </tbody>
                        ))}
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
    const loader = archive.kind === 'loader' && archive.loader ? loaderShort(t, archive.loader) : null;

    const onDelete = async () => {
        const ok = await confirm({
            title: t('mods.cache.deleteTitle', { name: archive.fileName }),
            description: t('mods.cache.deleteBody'),
            body: archive.inUseBy.length ? (
                <p className="text-sm text-warning-ink">{loader ? t('mods.cache.deleteLoaderInUse', { loader }) : t('mods.cache.deleteInUse', { count: archive.inUseBy.length })}</p>
            ) : undefined,
            confirmLabel: t('mods.cache.delete'),
            tone: 'danger',
        });
        if (ok) remove.mutate({ archiveId: archive.id });
    };

    return (
        <tr className={cn('align-middle even:bg-card', remove.isPending && 'opacity-60')}>
            <td className="py-2 pr-3 pl-5">
                <div className="flex min-w-0 items-center gap-2">
                    {loader ? (
                        <Badge variant="flag" tone="secondary" className="shrink-0">
                            {t('mods.cache.loaderBadge', { loader })}
                        </Badge>
                    ) : null}
                    <PlainText text={archive.fileName} className="selectable block min-w-0 truncate font-mono text-[0.8125rem] text-text" />
                </div>
            </td>
            <td className="py-2 pr-3 text-sm">
                {archive.inUseBy.length === 0 ? (
                    <span className="font-bold text-muted">{t('mods.cache.unused')}</span>
                ) : loader ? (
                    <span className="text-text">{t('mods.cache.loaderInUse', { loader, version: archive.version ?? '' })}</span>
                ) : sameGame ? (
                    <PlainText text={users.join(', ')} lines={1} className="text-text" />
                ) : (
                    <span className="text-text">{t('mods.cache.otherGameMods', { count: archive.inUseBy.length })}</span>
                )}
            </td>
            <td className="py-2 pr-3 text-right text-sm text-muted tabular">{formatBytes(archive.sizeBytes, locale)}</td>
            <td className="truncate py-2 pr-3 text-sm text-muted max-[1100px]:hidden" title={formatDateTime(archive.modifiedAt, locale)}>
                {formatRelative(archive.modifiedAt, locale)}
            </td>
            <td className="py-2 pr-5 text-right">
                <BlockButton size="xs" tooltip={t('tips.mods.cacheDelete')} title={t('mods.cache.deleteShort')} aria-label={t('mods.cache.deleteNamed', { name: archive.fileName })} loading={remove.isPending} onClick={() => void onDelete()} />
            </td>
        </tr>
    );
}
