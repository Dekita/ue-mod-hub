/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/ModDetailsPanels.tsx
*
* The tab panels of the details dialog: Details (gallery, requirements, description), Files and
* Changelog.
*
*/
import type { NexusMod } from '@shared/types';
import { BlockButton, ErrorState, Inset, Rule, Skeleton, TabsContent } from '@/components/ui';
import { PlainText, SafeBBCode } from '@/components/safe';
import { formatDate } from '@/lib/format';
import { useI18n } from '@/i18n';
import { ModGallery } from './gallery/ModGallery';
import type { InstallContext } from './install-context';
import { FileRow, FreeAccountNote } from './ModFileRow';
import { ModRequirements } from './ModRequirements';
import { needsKey } from './useModDetails';
import type { ModDetailsData } from './useModDetails';

interface DescriptionPanelProps {
    details: ModDetailsData;
    gameId: string;
    modId: number;
    summary?: NexusMod | null;
    picked: number;
    onPick: (index: number) => void;
    onExpand: (index: number) => void;
    onOpenMod: (modId: number) => void;
    onOpenLoaders: () => void;
}

export function DescriptionPanel({ details, gameId, modId, summary, picked, onPick, onExpand, onOpenMod, onOpenLoaders }: DescriptionPanelProps) {
    const { t } = useI18n();
    const { mod, media, data, loading, hidden, installed, installedFile, gallery, tags, pageUrl, refreshing, onRefresh } = details;
    return (
        <TabsContent value="description" className="flex flex-col gap-3.5">
            <ModGallery
                images={gallery}
                placeholder={summary?.thumbnailUrl ? { thumbUrl: summary.thumbnailUrl, blurredThumbUrl: summary.blurredThumbnailUrl } : null}
                loading={media.isLoading}
                hidden={hidden}
                picked={picked}
                onPick={onPick}
                onExpand={onExpand}
            />
            {tags.length > 0 ? (
                <p className="text-sm text-muted">
                    <span className="font-bold text-heading">{t('mods.details.tags')}</span> <PlainText text={tags.join('  ·  ')} />
                </p>
            ) : null}
            {installed ? (
                <p className="text-[0.875rem] text-muted">
                    <em className="font-bold text-acc-text not-italic">{t(installed.enabled ? 'mods.details.youHave' : 'mods.details.youHaveOff')}</em>{' '}
                    {installedFile ? <PlainText text={`${installedFile.name} · ${t('app.version', { version: installedFile.version })}`} /> : t('app.version', { version: installed.version })}
                </p>
            ) : null}
            {data && !data.available ? <p className="font-bold text-warning-ink">{t('mods.details.unavailable')}</p> : null}
            <ModRequirements gameId={gameId} modId={modId} onOpenMod={onOpenMod} onOpenLoaders={onOpenLoaders} />
            {loading || (!data?.description && (mod.isLoading || media.isLoading)) ? (
                <div className="flex flex-col gap-2">
                    <Skeleton className="h-4 w-3/4" />
                    <Skeleton className="h-4 w-full" />
                    <Skeleton className="h-4 w-5/6" />
                    <Skeleton className="h-4 w-2/3" />
                </div>
            ) : hidden ? (
                <Inset className="px-6 py-6 text-center">
                    <p className="text-muted">{t('mods.details.adultHidden')}</p>
                </Inset>
            ) : data?.description ? (
                <SafeBBCode source={data.description} pageUrl={pageUrl} />
            ) : data?.summary ? (
                <PlainText as="p" text={data.summary} preserveLines className="text-text" />
            ) : (
                <p className="text-muted">{t('mods.details.noDescription')}</p>
            )}
            <div className="flex justify-end pt-1">
                <BlockButton size="xs" variant="ghost" tooltip={t('tips.mods.refresh')} title={t('mods.details.refresh')} loading={refreshing || media.isRefetching} onClick={() => void onRefresh()} />
            </div>
        </TabsContent>
    );
}

export function FilesPanel({ details, ctx, modId }: { details: ModDetailsData; ctx: InstallContext; modId: number }) {
    const { t } = useI18n();
    const { files, ordered } = details;
    return (
        <TabsContent value="files" className="flex flex-col gap-3">
            <FreeAccountNote ctx={needsKey(files.error) ? { ...ctx, hasKey: false } : ctx} />
            {!ctx.hasKey || needsKey(files.error) ? null : files.isLoading ? (
                <div className="flex flex-col gap-3">
                    <Skeleton className="h-14 rounded-lg" />
                    <Skeleton className="h-14 rounded-lg" />
                </div>
            ) : files.isError ? (
                <ErrorState size="sm" error={files.error} onRetry={() => void files.refetch()} />
            ) : ordered.length === 0 ? (
                <p className="text-muted">{t('mods.details.noFiles')}</p>
            ) : (
                <ul className="flex flex-col">
                    {ordered.map((file, i) => (
                        <FileRow key={file.fileId} ctx={ctx} modId={modId} file={file} first={i === 0} />
                    ))}
                </ul>
            )}
        </TabsContent>
    );
}

export function ChangelogPanel({ details }: { details: ModDetailsData }) {
    const { t, locale } = useI18n();
    const { files, changelogs } = details;
    return (
        <TabsContent value="changelog">
            {files.isLoading ? (
                <Skeleton className="h-20 rounded-lg" />
            ) : changelogs.length === 0 ? (
                <p className="text-muted">{t('mods.details.noChangelog')}</p>
            ) : (
                <ol className="flex flex-col gap-3.5">
                    {changelogs.map(({ file, text }, i) => (
                        <li key={file.fileId} className="flex flex-col gap-1.5">
                            {i > 0 ? <Rule className="mb-2" /> : null}
                            <div className="flex items-baseline gap-3">
                                <span className="font-extrabold text-heading tabular">{t('mods.details.version', { version: file.version || '?' })}</span>
                                <PlainText text={file.name} className="min-w-0 flex-1 truncate text-muted" />
                                <span className="shrink-0 text-sm text-muted">{formatDate(file.uploadedAt, locale)}</span>
                            </div>
                            <PlainText as="p" text={text} preserveLines className="selectable leading-relaxed text-text" />
                        </li>
                    ))}
                </ol>
            )}
        </TabsContent>
    );
}
