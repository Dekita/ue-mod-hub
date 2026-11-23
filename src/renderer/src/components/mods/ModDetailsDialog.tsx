import { useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import type { NexusFile } from '@shared/types';
import { Badge, BlockButton, Dialog, ErrorState, Facts, FrameBox, Inset, Rule, Skeleton, Tabs, TabsContent, TabsList, TabsTrigger, toast } from '@/components/ui';
import { PlainText, SafeBBCode, openExternal } from '@/components/safe';
import { queryKeys, useCommandMutation, useCommandQuery } from '@/data';
import { formatBytes, formatCompact, formatDate, formatRelative } from '@/lib/format';
import { useI18n } from '@/i18n';
import { BlockNav } from './BlockNav';
import { useAdultReveal } from './install-context';
import type { InstallContext } from './install-context';
import { ManageInstalled } from './ManageInstalled';
import { ModArt } from './ModArt';
import { NexusInstallButton, useNexusFileInstall } from './NexusInstallButton';
import { groupFiles, htmlToText, nexusModUrl, primaryFile } from './nexus';

export interface ModDetailsDialogProps {
    ctx: InstallContext;
    modId: number;
    open: boolean;
    onOpenChange: (open: boolean) => void;
}

type DetailsTab = 'description' | 'files' | 'changelog' | 'manage';

/**
 * Nexus mod details (the mockup modal): title + facts line, framed picture, Details / Files /
 * Changelog (+ Manage when installed), and the main-file install block in the footer.
 */
export function ModDetailsDialog({ ctx, modId, open, onOpenChange }: ModDetailsDialogProps) {
    const { t, locale } = useI18n();
    const { game } = ctx;
    const queryClient = useQueryClient();
    const args = { gameId: game.id, modId };
    const mod = useCommandQuery('nexus.mod', args);
    const files = useCommandQuery('nexus.files', args);
    const [tab, setTab] = useState<DetailsTab>('description');
    const revealed = useAdultReveal((s) => s.revealed.has(modId));
    const reveal = useAdultReveal((s) => s.reveal);

    const refreshMod = useCommandMutation('nexus.mod', {
        onSuccess: (data) => queryClient.setQueryData(queryKeys.command('nexus.mod', args), data),
    });
    const refreshFiles = useCommandMutation('nexus.files', {
        onSuccess: (data) => queryClient.setQueryData(queryKeys.command('nexus.files', args), data),
    });
    const refreshing = refreshMod.isPending || refreshFiles.isPending;
    const onRefresh = async () => {
        const results = await Promise.allSettled([refreshMod.mutateAsync({ ...args, refresh: true }), refreshFiles.mutateAsync({ ...args, refresh: true })]);
        if (results.every((r) => r.status === 'fulfilled')) toast.success(t('mods.details.refreshed'));
    };

    const data = mod.data;
    const hidden = Boolean(data?.adult) && !revealed;
    const installed = ctx.installed.get(modId);
    const installedFile = installed ? files.data?.find((f) => f.fileId === installed.nexus?.fileId) : undefined;
    const pageUrl = game.nexusSlug ? nexusModUrl(game.nexusSlug, modId) : null;
    const ordered = groupFiles(files.data ?? []).flatMap((g) => g.files);
    const main = primaryFile(files.data ?? []);
    const changelogs = (files.data ?? []).filter((f) => htmlToText(f.changelogHtml)).sort((a, b) => (b.uploadedAt ?? '').localeCompare(a.uploadedAt ?? ''));
    const activeTab: DetailsTab = tab === 'manage' && !installed ? 'description' : tab;

    return (
        <Tabs value={activeTab} onValueChange={(v) => setTab(v as DetailsTab)}>
            <Dialog
                open={open}
                onOpenChange={onOpenChange}
                size="lg"
                className="h-[min(880px,100%)]"
                title={mod.isLoading ? <Skeleton className="h-7 w-72" /> : <PlainText text={data?.name ?? `#${modId}`} lines={2} />}
                description={
                    data ? (
                        <Facts
                            parts={[
                                <PlainText key="by" text={t('mods.details.by', { author: data.author || data.uploaderName })} />,
                                data.version ? t('mods.details.version', { version: data.version }) : null,
                                <>
                                    <em>{formatCompact(data.downloads, locale)}</em> {t('mods.details.downloadsWord')}
                                </>,
                                <>
                                    <em>{formatCompact(data.endorsements, locale)}</em> {t('mods.details.endorsementsWord')}
                                </>,
                                data.updatedAt ? t('mods.details.updatedAgo', { time: formatRelative(data.updatedAt, locale) }) : null,
                                data.adult ? t('mods.browse.adult') : null,
                            ]}
                        />
                    ) : undefined
                }
                media={
                    <>
                        {mod.isLoading ? (
                            <Skeleton className="h-[clamp(96px,30vh,300px)] [@media(max-height:760px)]:h-24 rounded-lg" />
                        ) : (
                            <FrameBox className="relative h-[clamp(96px,30vh,300px)] [@media(max-height:760px)]:h-24">
                                <ModArt url={data?.pictureUrl} blurred={hidden} eager className="size-full" />
                                {hidden ? (
                                    <div className="absolute inset-0 grid place-items-center">
                                        <BlockButton size="xs" title={t('mods.card.reveal')} onClick={() => reveal(modId)} />
                                    </div>
                                ) : null}
                            </FrameBox>
                        )}
                        <div className="pt-3.5">
                            <TabsList aria-label={t('mods.details.tabsLabel')}>
                                <TabsTrigger value="description">{t('mods.details.tabs.description')}</TabsTrigger>
                                <TabsTrigger value="files" adornment={files.data ? files.data.length : null}>
                                    {t('mods.details.tabs.files')}
                                </TabsTrigger>
                                <TabsTrigger value="changelog">{t('mods.details.tabs.changelog')}</TabsTrigger>
                                {installed ? <TabsTrigger value="manage">{t('mods.details.tabs.manage')}</TabsTrigger> : null}
                            </TabsList>
                        </div>
                    </>
                }
                footerClassName="block"
                footer={<DetailsFooter ctx={ctx} modId={modId} main={main} filesLoading={files.isLoading} pageUrl={pageUrl} />}
            >
                {mod.isError ? (
                    <ErrorState title={t('mods.details.notFound')} error={mod.error} onRetry={() => void mod.refetch()} retrying={mod.isFetching} />
                ) : (
                    <>
                        <TabsContent value="description" className="flex flex-col gap-3.5">
                            {installed ? (
                                <p className="text-[0.9375rem] text-muted">
                                    <em className="font-bold text-acc-text not-italic">{t(installed.enabled ? 'mods.details.youHave' : 'mods.details.youHaveOff')}</em>{' '}
                                    {installedFile ? <PlainText text={`${installedFile.name} · v${installedFile.version}`} /> : `v${installed.version}`}
                                </p>
                            ) : null}
                            {data && !data.available ? <p className="font-bold text-warning-ink">{t('mods.details.unavailable')}</p> : null}
                            {mod.isLoading ? (
                                <div className="flex flex-col gap-2">
                                    <Skeleton className="h-4 w-3/4" />
                                    <Skeleton className="h-4 w-full" />
                                    <Skeleton className="h-4 w-5/6" />
                                    <Skeleton className="h-4 w-2/3" />
                                </div>
                            ) : hidden ? (
                                <Inset className="flex flex-col items-center gap-3 px-6 py-6 text-center">
                                    <p className="text-muted">{t('mods.details.adultHidden')}</p>
                                    <BlockButton size="xs" title={t('mods.details.showAnyway')} onClick={() => reveal(modId)} />
                                </Inset>
                            ) : data?.description ? (
                                <SafeBBCode source={data.description} />
                            ) : data?.summary ? (
                                <PlainText as="p" text={data.summary} preserveLines className="text-text" />
                            ) : (
                                <p className="text-muted">{t('mods.details.noDescription')}</p>
                            )}
                            <div className="flex justify-end pt-1">
                                <BlockButton size="xs" variant="ghost" title={t('mods.details.refresh')} loading={refreshing} onClick={() => void onRefresh()} />
                            </div>
                        </TabsContent>

                        <TabsContent value="files" className="flex flex-col gap-3">
                            <FreeAccountNote ctx={ctx} />
                            {files.isLoading ? (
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

                        <TabsContent value="changelog">
                            {files.isLoading ? (
                                <Skeleton className="h-20 rounded-lg" />
                            ) : changelogs.length === 0 ? (
                                <p className="text-muted">{t('mods.details.noChangelog')}</p>
                            ) : (
                                <ol className="flex flex-col gap-3.5">
                                    {changelogs.map((file, i) => (
                                        <li key={file.fileId} className="flex flex-col gap-1.5">
                                            {i > 0 ? <Rule className="mb-2" /> : null}
                                            <div className="flex items-baseline gap-3">
                                                <span className="font-extrabold text-heading tabular">{t('mods.details.version', { version: file.version || '?' })}</span>
                                                <PlainText text={file.name} className="min-w-0 flex-1 truncate text-muted" />
                                                <span className="shrink-0 text-sm text-muted">{formatDate(file.uploadedAt, locale)}</span>
                                            </div>
                                            <PlainText as="p" text={htmlToText(file.changelogHtml)} preserveLines className="selectable leading-relaxed text-text" />
                                        </li>
                                    ))}
                                </ol>
                            )}
                        </TabsContent>

                        {installed ? (
                            <TabsContent value="manage">
                                <ManageInstalled gameId={game.id} nexusSlug={game.nexusSlug} mod={installed} onReinstall={() => setTab('files')} />
                            </TabsContent>
                        ) : null}
                    </>
                )}
            </Dialog>
        </Tabs>
    );
}

/** Missing key: one line above the file rows (the free-account line sits above the footer block). */
function FreeAccountNote({ ctx }: { ctx: InstallContext }) {
    const { t } = useI18n();
    if (!ctx.hasKey) return <p className="text-sm text-muted">{t('mods.install.noKey')}</p>;
    return null;
}

/** Explains the free-account flow: "Mod Manager Download" on nexusmods.com opens the nxm:// prompt here. */
export function PremiumNote({ ctx, className }: { ctx: InstallContext; className?: string }) {
    const { t } = useI18n();
    return (
        <p className={className ?? 'text-sm text-muted'}>
            <span className="font-bold text-heading">{t('mods.install.premiumTitle')}</span> {t('mods.install.premiumBody')}
            {!ctx.nxmLinks ? (
                <>
                    {' '}
                    <span className="text-warning-ink">{t('mods.install.nxmOff')}</span>{' '}
                    <Link to="/settings/app" className="font-bold text-acc-text hover:underline">
                        {t('mods.install.nxmOffAction')}
                    </Link>
                </>
            ) : null}
        </p>
    );
}

function DetailsFooter({ ctx, modId, main, filesLoading, pageUrl }: { ctx: InstallContext; modId: number; main: NexusFile | null; filesLoading: boolean; pageUrl: string | null }) {
    const { t, locale } = useI18n();
    const state = useNexusFileInstall(ctx, modId, main?.fileId ?? null);
    const fileLine = main ? t('mods.details.mainFileSub', { file: main.name, version: main.version ? `v${main.version}` : '', size: formatBytes(main.sizeBytes, locale) }) : '';

    let accent: ReactNode;
    if (!ctx.hasKey) {
        accent = <BlockNav to="/settings/nexus" variant="accent" title={t('mods.browse.connect')} subtitle={t('mods.browse.connectSub')} />;
    } else if (filesLoading) {
        accent = <BlockButton variant="accent" loading title={t('mods.details.installMain')} subtitle={t('mods.details.lookingForFiles')} />;
    } else if (!main || state.mode === 'none') {
        accent = <BlockButton variant="accent" disabled title={t('mods.details.installMain')} subtitle={t('mods.details.noMainFile')} />;
    } else if (state.mode === 'busy') {
        accent = <BlockButton variant="accent" loading title={<span className="tabular">{state.busyLabel}</span>} subtitle={fileLine} />;
    } else if (state.mode === 'browser') {
        accent = (
            <BlockButton
                variant="accent"
                title={t('mods.install.mmDownload')}
                subtitle={state.premiumFailed ? t('mods.install.premiumFailedSub') : t('mods.install.mmDownloadSub')}
                onClick={state.run}
            />
        );
    } else {
        const title = state.isInstalledFile ? t('mods.details.reinstallMain') : state.isOtherFileInstalled ? t('mods.details.updateMain') : t('mods.details.installMain');
        accent = <BlockButton variant={state.isInstalledFile ? 'default' : 'accent'} title={title} subtitle={fileLine} onClick={state.run} />;
    }

    return (
        <div className="flex w-full flex-col gap-2.5">
            {ctx.hasKey && !ctx.isPremium && state.mode === 'browser' ? <PremiumNote ctx={ctx} className="px-2 text-sm text-muted" /> : null}
            <div className="grid grid-cols-[minmax(0,1fr)_220px] gap-3 max-[700px]:grid-cols-1">
                {accent}
                {pageUrl ? <BlockButton title={t('mods.details.openNexus')} subtitle={t('mods.details.openNexusSub')} onClick={() => void openExternal(pageUrl)} /> : null}
            </div>
        </div>
    );
}

function FileRow({ ctx, modId, file, first }: { ctx: InstallContext; modId: number; file: NexusFile; first: boolean }) {
    const { t, locale } = useI18n();
    const installed = ctx.installed.get(modId)?.nexus?.fileId === file.fileId;
    const cached = ctx.cached.has(`${modId}:${file.fileId}`);
    return (
        <li className={first ? 'flex items-center gap-4 pb-3' : 'flex items-center gap-4 border-t-3 border-edge py-3'}>
            <div className="min-w-0 flex-1">
                <PlainText text={file.name} className="block truncate font-bold text-heading" />
                <Facts
                    className="text-sm"
                    parts={[
                        file.version ? t('mods.details.version', { version: file.version }) : null,
                        formatBytes(file.sizeBytes, locale),
                        formatDate(file.uploadedAt, locale),
                        t(`mods.details.categories.${file.category === 'other' ? 'otherFiles' : file.category}`),
                        file.isPrimary ? t('mods.details.primary') : null,
                        cached && !installed ? { em: t('mods.install.cached') } : null,
                    ]}
                />
                {file.description ? <PlainText as="p" text={file.description} lines={2} className="mt-0.5 text-sm text-muted" /> : null}
            </div>
            {installed ? (
                <Badge variant="flag" tone="secondary" size="md">
                    {t('mods.details.installedBadge')}
                </Badge>
            ) : null}
            <NexusInstallButton ctx={ctx} modId={modId} fileId={file.fileId} size="xs" variant={file.category === 'main' && !installed ? 'primary' : 'default'} className="min-w-[96px] shrink-0" />
        </li>
    );
}
