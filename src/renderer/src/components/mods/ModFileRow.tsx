/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/ModFileRow.tsx
* 
* Rows of the Files tab in the Nexus mod details dialog, and the note shown there without an API key.
* 
*/
import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { NexusFile } from '@shared/types';
import { Badge, Caret, ErrorState, Facts, Skeleton } from '@/components/ui';
import { PlainText } from '@/components/safe';
import { formatBytes, formatDate } from '@/lib/format';
import { useCommandQuery } from '@/data';
import { useI18n } from '@/i18n';
import { ArchiveTree } from './ArchiveContents';
import { archiveTotals } from './archive-tree';
import { installedFile } from './install-context';
import type { InstallContext } from './install-context';
import { NexusInstallButton } from './NexusInstallButton';
import { htmlToText } from './nexus';

/** Missing key: one line above the file rows (the free-account line sits above the footer block). */
export function FreeAccountNote({ ctx }: { ctx: InstallContext }) {
    const { t } = useI18n();
    if (!ctx.hasKey) return <p className="text-sm text-muted">{t('mods.install.noKey')}</p>;
    return null;
}

/** One file on the Files tab with its facts, install button and what's inside (when Nexus lists it). */
export function FileRow({ ctx, modId, file, first }: { ctx: InstallContext; modId: number; file: NexusFile; first: boolean }) {
    const { t, locale } = useI18n();
    const [showContents, setShowContents] = useState(false);
    const installed = Boolean(installedFile(ctx, modId, file.fileId));
    const cached = ctx.cached.has(`${modId}:${file.fileId}`);
    const contentsId = `file-contents-${file.fileId}`;
    // Archived files are only listed when the user already has them (see listedFiles).
    const archived = file.category === 'archived';
    // Nexus sends file descriptions with HTML line breaks and entities.
    const description = useMemo(() => htmlToText(file.description), [file.description]);
    return (
        <li className={first ? 'flex flex-col gap-2 pb-3' : 'flex flex-col gap-2 border-t-3 border-edge py-3'} data-archived={archived ? 'true' : undefined}>
            <div className="flex items-center gap-4">
                <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-2">
                        <PlainText text={file.name} className="min-w-0 truncate font-bold text-heading" />
                        {archived ? (
                            <Badge variant="flag" tone="warning" className="shrink-0">
                                {t('mods.details.archivedBadge')}
                            </Badge>
                        ) : null}
                    </div>
                    <Facts
                        className="text-sm"
                        parts={[
                            file.version ? t('mods.details.version', { version: file.version }) : null,
                            formatBytes(file.sizeBytes, locale),
                            formatDate(file.uploadedAt, locale),
                            archived ? null : t(`mods.details.categories.${file.category === 'other' ? 'otherFiles' : file.category}`),
                            file.isPrimary ? t('mods.details.primary') : null,
                            cached && !installed ? { em: t('mods.install.cached') } : null,
                        ]}
                    />
                    {archived ? <p className="mt-0.5 text-sm font-bold text-warning-ink">{t('mods.details.archivedNote')}</p> : null}
                    {description ? <PlainText as="p" text={description} lines={2} preserveLines className="mt-0.5 text-sm text-muted" /> : null}
                    <button
                        type="button"
                        className="mt-1 inline-flex items-center gap-1 rounded-md text-sm font-bold text-text hover:text-heading"
                        aria-expanded={showContents}
                        aria-controls={contentsId}
                        onClick={() => setShowContents((v) => !v)}
                    >
                        {t(showContents ? 'mods.details.hideContents' : 'mods.details.showContents')}
                        <Caret open={showContents} className="size-4" />
                    </button>
                </div>
                {installed ? (
                    <Badge variant="flag" tone="secondary" size="md">
                        {t('mods.details.installedBadge')}
                    </Badge>
                ) : null}
                <NexusInstallButton ctx={ctx} modId={modId} fileId={file.fileId} category={file.category} variant={file.category === 'main' && !installed ? 'primary' : 'default'} className="min-w-[96px] shrink-0" />
            </div>
            {showContents ? <FileContents id={contentsId} gameId={ctx.game.id} modId={modId} file={file} /> : null}
        </li>
    );
}

/** The folders and files inside one upload, from Nexus's contents list. */
function FileContents({ id, gameId, modId, file }: { id: string; gameId: string; modId: number; file: NexusFile }) {
    const { t, locale } = useI18n();
    const contents = useCommandQuery('nexus.fileContents', { gameId, modId, fileId: file.fileId });
    const label = t('mods.details.contentsOf', { file: file.name });
    let body: ReactNode;
    if (contents.isLoading) {
        body = <Skeleton className="h-24 w-full" />;
    } else if (contents.isError) {
        body = <ErrorState size="sm" title={t('mods.details.contentsFailed')} error={contents.error} onRetry={() => void contents.refetch()} retrying={contents.isFetching} />;
    } else if (!contents.data || contents.data.entries.length === 0) {
        body = <p className="text-sm text-muted">{t('mods.details.noContents')}</p>;
    } else {
        const totals = archiveTotals(contents.data.entries);
        body = (
            <>
                <ArchiveTree entries={contents.data.entries} label={label} />
                <p className="text-sm text-muted tabular">
                    {t('mods.local.entries', { count: totals.files, size: formatBytes(totals.bytes, locale) })}
                    {contents.data.truncated ? ` · ${t('mods.details.contentsTruncated')}` : null}
                </p>
            </>
        );
    }
    return (
        <div id={id} className="flex flex-col gap-1.5" data-testid="file-contents">
            {body}
        </div>
    );
}
