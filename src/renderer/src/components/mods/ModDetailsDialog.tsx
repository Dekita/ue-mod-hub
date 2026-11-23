import { useState } from 'react';
import type { ReactNode } from 'react';
import { CalendarClock, CheckCircle2, Download, Eye, ExternalLink as ExternalLinkIcon, Info, RefreshCw, ThumbsUp } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import type { NexusFile } from '@shared/types';
import { Badge, Button, Dialog, ErrorState, Skeleton, Tabs, TabsContent, TabsList, TabsTrigger, toast } from '@/components/ui';
import { PlainText, SafeBBCode, openExternal } from '@/components/safe';
import { queryKeys, useCommandMutation, useCommandQuery } from '@/data';
import { cn } from '@/lib/cn';
import { formatBytes, formatCompact, formatDate, formatNumber } from '@/lib/format';
import { useI18n } from '@/i18n';
import { useAdultReveal } from './install-context';
import type { InstallContext } from './install-context';
import { ModArt } from './ModArt';
import { NexusInstallButton } from './NexusInstallButton';
import { groupFiles, htmlToText, nexusModUrl } from './nexus';

export interface ModDetailsDialogProps {
    ctx: InstallContext;
    modId: number;
    open: boolean;
    onOpenChange: (open: boolean) => void;
}

/** Nexus mod details: header, description (SafeBBCode), files by category with install buttons, changelog. */
export function ModDetailsDialog({ ctx, modId, open, onOpenChange }: ModDetailsDialogProps) {
    const { t, locale } = useI18n();
    const { game } = ctx;
    const queryClient = useQueryClient();
    const args = { gameId: game.id, modId };
    const mod = useCommandQuery('nexus.mod', args);
    const files = useCommandQuery('nexus.files', args);
    const [tab, setTab] = useState<'description' | 'files' | 'changelog'>('description');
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
        const results = await Promise.allSettled([
            refreshMod.mutateAsync({ ...args, refresh: true }),
            refreshFiles.mutateAsync({ ...args, refresh: true }),
        ]);
        if (results.every((r) => r.status === 'fulfilled')) toast.success(t('mods.details.refreshed'));
    };

    const data = mod.data;
    const hidden = Boolean(data?.adult) && !revealed;
    const installed = ctx.installed.get(modId);
    const installedFile = installed ? files.data?.find((f) => f.fileId === installed.nexus?.fileId) : undefined;
    const pageUrl = game.nexusSlug ? nexusModUrl(game.nexusSlug, modId) : null;
    const groups = groupFiles(files.data ?? []);
    const changelogs = (files.data ?? [])
        .filter((f) => htmlToText(f.changelogHtml))
        .sort((a, b) => (b.uploadedAt ?? '').localeCompare(a.uploadedAt ?? ''));
    const premiumHint = ctx.hasKey && !ctx.isPremium;

    return (
        <Dialog
            open={open}
            onOpenChange={onOpenChange}
            size="xl"
            className="h-[min(860px,100%)]"
            media={
                <div className="relative h-36 shrink-0 overflow-hidden border-b border-line [@media(max-height:760px)]:h-20">
                    {mod.isLoading ? <Skeleton className="size-full rounded-none" /> : <ModArt url={data?.pictureUrl} blurred={hidden} eager className="size-full" />}
                    <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-surface-1 via-surface-1/30 to-transparent" />
                    {hidden ? (
                        <Button size="sm" icon={Eye} className="absolute top-3 right-12" onClick={() => reveal(modId)}>
                            {t('mods.details.showAnyway')}
                        </Button>
                    ) : null}
                </div>
            }
            title={mod.isLoading ? <Skeleton className="h-6 w-64" /> : <PlainText text={data?.name ?? `#${modId}`} lines={2} />}
            description={
                data ? (
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <PlainText text={t('mods.details.by', { author: data.author || data.uploaderName })} />
                        <Badge>{t('mods.details.version', { version: data.version || '?' })}</Badge>
                        {data.adult ? <Badge tone="warning">{t('mods.browse.adult')}</Badge> : null}
                    </span>
                ) : undefined
            }
            bodyClassName="pb-5"
        >
            {mod.isError ? (
                <ErrorState title={t('mods.details.notFound')} error={mod.error} onRetry={() => void mod.refetch()} retrying={mod.isFetching} />
            ) : (
                <div className="flex flex-col gap-4">
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                        <dl className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
                            <Stat icon={Download} label={t('mods.details.downloads')} value={data ? formatCompact(data.downloads, locale) : null} title={data ? formatNumber(data.downloads, locale) : undefined} />
                            <Stat icon={ThumbsUp} label={t('mods.details.endorsements')} value={data ? formatCompact(data.endorsements, locale) : null} title={data ? formatNumber(data.endorsements, locale) : undefined} />
                            <Stat icon={CalendarClock} label={t('mods.details.updated')} value={data ? formatDate(data.updatedAt, locale) : null} />
                        </dl>
                        <div className="ml-auto flex items-center gap-1.5">
                            <Button size="sm" variant="ghost" icon={RefreshCw} loading={refreshing} onClick={() => void onRefresh()}>
                                {t('mods.details.refresh')}
                            </Button>
                            {pageUrl ? (
                                <Button size="sm" iconRight={ExternalLinkIcon} onClick={() => void openExternal(pageUrl)}>
                                    {t('mods.details.openNexus')}
                                </Button>
                            ) : null}
                        </div>
                    </div>

                    {installed ? (
                        <div className="flex items-center gap-2.5 rounded-lg border border-success/35 bg-success/10 px-3 py-2 text-sm">
                            <CheckCircle2 className="size-4 shrink-0 text-success-ink" aria-hidden />
                            <span className="min-w-0 flex-1 truncate">
                                {t(installed.enabled ? 'mods.details.installedAs' : 'mods.details.installedDisabled', {
                                    file: installedFile ? `${installedFile.name} · v${installedFile.version}` : `v${installed.version}`,
                                })}
                            </span>
                            <Link to="/mods/installed" onClick={() => onOpenChange(false)} className="shrink-0 text-xs font-medium text-primary-ink hover:underline">
                                {t('mods.tabs.installed')}
                            </Link>
                        </div>
                    ) : null}

                    {data && !data.available ? (
                        <div role="status" className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning-ink">
                            {t('mods.details.unavailable')}
                        </div>
                    ) : null}

                    <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)} variant="pills">
                        <TabsList className="self-start">
                            <TabsTrigger value="description">{t('mods.details.tabs.description')}</TabsTrigger>
                            <TabsTrigger value="files" adornment={files.data ? <span className="text-xs text-fg-subtle tabular">{files.data.length}</span> : null}>
                                {t('mods.details.tabs.files')}
                            </TabsTrigger>
                            <TabsTrigger value="changelog">{t('mods.details.tabs.changelog')}</TabsTrigger>
                        </TabsList>

                        <TabsContent value="description" className="pt-4">
                            {mod.isLoading ? (
                                <div className="flex flex-col gap-2">
                                    <Skeleton className="h-4 w-3/4" />
                                    <Skeleton className="h-4 w-full" />
                                    <Skeleton className="h-4 w-5/6" />
                                    <Skeleton className="h-4 w-2/3" />
                                </div>
                            ) : hidden ? (
                                <div className="flex flex-col items-center gap-3 rounded-lg border border-line bg-surface-2 p-6 text-center">
                                    <p className="text-sm text-fg-muted">{t('mods.details.adultHidden')}</p>
                                    <Button size="sm" icon={Eye} onClick={() => reveal(modId)}>
                                        {t('mods.details.showAnyway')}
                                    </Button>
                                </div>
                            ) : data?.description ? (
                                <SafeBBCode source={data.description} />
                            ) : data?.summary ? (
                                <PlainText as="p" text={data.summary} preserveLines className="text-sm text-fg-muted" />
                            ) : (
                                <p className="text-sm text-fg-muted">{t('mods.details.noDescription')}</p>
                            )}
                        </TabsContent>

                        <TabsContent value="files" className="pt-4">
                            {premiumHint ? <PremiumNote ctx={ctx} /> : !ctx.hasKey ? <Note>{t('mods.install.noKey')}</Note> : null}
                            {files.isLoading ? (
                                <div className="flex flex-col gap-2">
                                    <Skeleton className="h-16 rounded-lg" />
                                    <Skeleton className="h-16 rounded-lg" />
                                </div>
                            ) : files.isError ? (
                                <ErrorState size="sm" error={files.error} onRetry={() => void files.refetch()} />
                            ) : groups.length === 0 ? (
                                <p className="text-sm text-fg-muted">{t('mods.details.noFiles')}</p>
                            ) : (
                                <div className="flex flex-col gap-4">
                                    {groups.map((group) => (
                                        <section key={group.category} aria-labelledby={`files-${group.category}`}>
                                            <h3 id={`files-${group.category}`} className="mb-1.5 text-2xs font-semibold tracking-wider text-fg-subtle uppercase">
                                                {t(`mods.details.categories.${group.category === 'other' ? 'otherFiles' : group.category}`)}
                                            </h3>
                                            <ul className="flex flex-col gap-1.5">
                                                {group.files.map((file) => (
                                                    <FileRow key={file.fileId} ctx={ctx} modId={modId} file={file} />
                                                ))}
                                            </ul>
                                        </section>
                                    ))}
                                </div>
                            )}
                        </TabsContent>

                        <TabsContent value="changelog" className="pt-4">
                            {files.isLoading ? (
                                <Skeleton className="h-20 rounded-lg" />
                            ) : changelogs.length === 0 ? (
                                <p className="text-sm text-fg-muted">{t('mods.details.noChangelog')}</p>
                            ) : (
                                <ol className="flex flex-col gap-3">
                                    {changelogs.map((file) => (
                                        <li key={file.fileId} className="rounded-lg border border-line bg-surface-2/60 p-3">
                                            <div className="flex items-center gap-2 text-sm font-semibold">
                                                <Badge tone="info">{t('mods.details.version', { version: file.version || '?' })}</Badge>
                                                <PlainText text={file.name} className="truncate" />
                                                <span className="ml-auto shrink-0 text-xs font-normal text-fg-subtle">{formatDate(file.uploadedAt, locale)}</span>
                                            </div>
                                            <PlainText as="p" text={htmlToText(file.changelogHtml)} preserveLines className="selectable mt-2 text-sm leading-relaxed text-fg-muted" />
                                        </li>
                                    ))}
                                </ol>
                            )}
                        </TabsContent>
                    </Tabs>
                </div>
            )}
        </Dialog>
    );
}

function Stat({ icon: Icon, label, value, title }: { icon: typeof Download; label: string; value: string | null; title?: string }) {
    return (
        <div className="flex items-center gap-1.5" title={title}>
            <Icon className="size-3.5 text-fg-subtle" aria-hidden />
            <dt className="sr-only">{label}</dt>
            <dd className="font-medium tabular">{value ?? <Skeleton className="h-4 w-10" />}</dd>
        </div>
    );
}

function Note({ children, className }: { children: ReactNode; className?: string }) {
    return (
        <div className={cn('mb-3 flex items-start gap-2.5 rounded-lg border border-info/35 bg-info/10 px-3 py-2.5 text-sm', className)}>
            <Info className="mt-0.5 size-4 shrink-0 text-info-ink" aria-hidden />
            <div className="min-w-0 flex-1">{children}</div>
        </div>
    );
}

/** Explains the free-account flow: "Mod manager download" on nexusmods.com opens the nxm:// prompt here. */
export function PremiumNote({ ctx, className }: { ctx: InstallContext; className?: string }) {
    const { t } = useI18n();
    return (
        <Note className={className}>
            <p className="font-medium text-fg">{t('mods.install.premiumTitle')}</p>
            <p className="mt-0.5 text-xs text-fg-muted">{t('mods.install.premiumBody')}</p>
            {!ctx.nxmLinks ? (
                <p className="mt-1.5 text-xs text-warning-ink">
                    {t('mods.install.nxmOff')}{' '}
                    <Link to="/settings/app" className="font-medium text-primary-ink hover:underline">
                        {t('mods.install.nxmOffAction')}
                    </Link>
                </p>
            ) : null}
        </Note>
    );
}

function FileRow({ ctx, modId, file }: { ctx: InstallContext; modId: number; file: NexusFile }) {
    const { t, locale } = useI18n();
    const installed = ctx.installed.get(modId)?.nexus?.fileId === file.fileId;
    const cached = ctx.cached.has(`${modId}:${file.fileId}`);
    return (
        <li className={cn('flex items-start gap-3 rounded-lg border bg-surface-2/60 px-3 py-2.5', installed ? 'border-success/40' : 'border-line')}>
            <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                    <PlainText text={file.name} className="text-sm font-medium text-fg" />
                    {file.version ? <Badge>{t('mods.details.version', { version: file.version })}</Badge> : null}
                    {installed ? (
                        <Badge tone="success" icon={CheckCircle2}>
                            {t('mods.details.installedBadge')}
                        </Badge>
                    ) : null}
                    {file.isPrimary ? <Badge tone="primary">{t('mods.details.primary')}</Badge> : null}
                </div>
                <p className="mt-0.5 text-xs text-fg-subtle tabular">
                    {formatBytes(file.sizeBytes, locale)} · {t('mods.details.uploaded', { date: formatDate(file.uploadedAt, locale) })}
                    {cached && !installed ? <span title={t('mods.install.cachedHint')}> · {t('mods.install.cached')}</span> : null}
                </p>
                {file.description ? <PlainText as="p" text={file.description} lines={2} className="mt-1 text-xs text-fg-muted" /> : null}
            </div>
            <NexusInstallButton ctx={ctx} modId={modId} fileId={file.fileId} primary={file.category === 'main' && !installed} />
        </li>
    );
}
