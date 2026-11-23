import { useEffect, useState } from 'react';
import { AlertTriangle, Cog, Download, FolderOpen, Info, RotateCw, SlidersHorizontal, Trash2 } from 'lucide-react';
import type { ManagedGame } from '@shared/types';
import { Badge, Button, Card, CardBody, CardHeader, IconButton, ProgressBar, Tooltip, confirm } from '@/components/ui';
import { useCommandMutation, useJobs, useUiStore } from '@/data';
import { cn } from '@/lib/cn';
import { useI18n } from '@/i18n';
import { Ue4ssSettingsDialog } from '@/pages/settings/Ue4ssSettingsDialog';
import { modloaderView } from './modloader-state';
import type { ModloaderView } from './modloader-state';

export interface ModloaderPanelViewProps {
    game: Pick<ManagedGame, 'name' | 'valid'>;
    view: ModloaderView;
    onInstall: () => void;
    onReinstall: () => void;
    onUninstall: () => void;
    onConfigure: () => void;
    onReveal: () => void;
    onShowActivity: () => void;
    uninstalling?: boolean;
}

/** Presentational mod loader card; every state is driven by `view`. */
export function ModloaderPanelView({ game, view, onInstall, onReinstall, onUninstall, onConfigure, onReveal, onShowActivity, uninstalling }: ModloaderPanelViewProps) {
    const { t } = useI18n();
    if (view.kind === 'hidden') return null;

    const badge =
        view.kind === 'installing' ? (
            <Badge tone="primary" dot>
                {view.reinstall ? t('play.modloader.reinstalling') : t('play.modloader.installing')}
            </Badge>
        ) : view.kind === 'installed' ? (
            <Badge tone="success" dot>
                {t('settings.modloader.states.installed')}
            </Badge>
        ) : (
            <Badge tone={view.required ? 'warning' : 'neutral'} dot>
                {t('settings.modloader.states.notInstalled')}
            </Badge>
        );

    return (
        <Card aria-labelledby="modloader-title" role="region" data-state={view.kind}>
            <CardHeader
                icon={<Cog className="size-4" aria-hidden />}
                title={<span id="modloader-title">{t('settings.modloader.name')}</span>}
                actions={badge}
            />
            <CardBody className="flex flex-col gap-3">
                {view.kind === 'notInstalled' ? (
                    <>
                        <p className="text-sm text-fg-muted">{t('play.modloader.what')}</p>
                        <div
                            className={cn(
                                'flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm',
                                view.required ? 'border-warning/35 bg-warning/10' : 'border-line bg-surface-0/40',
                            )}
                        >
                            {view.required ? (
                                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-ink" aria-hidden />
                            ) : (
                                <Info className="mt-0.5 size-4 shrink-0 text-fg-subtle" aria-hidden />
                            )}
                            <p className={view.required ? 'text-warning-ink' : 'text-fg-muted'}>
                                {view.required ? t('play.modloader.requiredBody', { game: game.name }) : t('play.modloader.optionalBody', { game: game.name })}
                            </p>
                        </div>
                        <LastError message={view.lastError} />
                        <div className="flex flex-wrap items-center gap-2">
                            <Button variant={view.required ? 'primary' : 'secondary'} icon={Download} onClick={onInstall} disabled={!game.valid}>
                                {t('settings.modloader.install')}
                            </Button>
                            <span className="text-xs text-fg-subtle">{t('play.modloader.installHint')}</span>
                        </div>
                    </>
                ) : view.kind === 'installing' ? (
                    <div className="flex flex-col gap-2" aria-live="polite">
                        <ProgressBar value={view.job && view.job.state === 'running' ? view.job.progress : null} label={t('play.modloader.installing')} />
                        <div className="flex items-center justify-between gap-2 text-xs text-fg-muted tabular">
                            <span className="truncate">
                                {!view.job ? t('play.modloader.starting') : view.job.state === 'queued' ? t('activity.queued') : (view.job.detail ?? t('play.modloader.installing'))}
                            </span>
                            {view.job?.state === 'running' && view.job.progress !== null ? <span>{Math.round(view.job.progress * 100)}%</span> : null}
                        </div>
                        <div>
                            <Button size="sm" variant="ghost" onClick={onShowActivity}>
                                {t('activity.open')}
                            </Button>
                        </div>
                    </div>
                ) : (
                    <>
                        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
                            <dt className="text-fg-muted">{t('play.modloader.version')}</dt>
                            <dd className="font-medium tabular">{view.version ?? t('common.unknown')}</dd>
                            <dt className="text-fg-muted">{t('play.modloader.channel')}</dt>
                            <dd className="font-medium">{view.channel ? t(`settings.modloader.channel.${view.channel}`) : t('common.unknown')}</dd>
                        </dl>
                        {view.external ? (
                            <div className="flex items-start gap-2.5 rounded-lg border border-info/30 bg-info/10 px-3 py-2.5 text-sm">
                                <Info className="mt-0.5 size-4 shrink-0 text-info-ink" aria-hidden />
                                <div>
                                    <p className="font-medium text-info-ink">{t('settings.modloader.external')}</p>
                                    <p className="mt-0.5 text-xs text-fg-muted">{t('play.modloader.externalBody')}</p>
                                </div>
                            </div>
                        ) : null}
                        <LastError message={view.lastError} />
                        <div className="flex flex-wrap items-center gap-1.5">
                            <Button size="sm" icon={SlidersHorizontal} onClick={onConfigure} disabled={!game.valid}>
                                {t('settings.modloader.configure')}
                            </Button>
                            <IconButton icon={FolderOpen} size="sm" label={t('common.openFolder')} onClick={onReveal} disabled={!game.valid} />
                            <div className="ml-auto flex items-center gap-1.5">
                                <Button size="sm" variant="ghost" icon={RotateCw} onClick={onReinstall} disabled={!game.valid}>
                                    {t('play.modloader.reinstall')}
                                </Button>
                                <Tooltip content={view.external ? t('play.modloader.externalNoUninstall') : null}>
                                    {/* span keeps the tooltip working while the button is disabled */}
                                    <span tabIndex={view.external ? 0 : undefined} className="inline-flex rounded-md focus-visible:outline-2 focus-visible:outline-focus">
                                        <Button size="sm" variant="ghost" icon={Trash2} onClick={onUninstall} loading={uninstalling} disabled={view.external || !game.valid}>
                                            {t('settings.modloader.uninstall')}
                                        </Button>
                                    </span>
                                </Tooltip>
                            </div>
                        </div>
                    </>
                )}
            </CardBody>
        </Card>
    );
}

function LastError({ message }: { message: string | null }) {
    const { t } = useI18n();
    if (!message) return null;
    return (
        <p role="alert" className="text-xs break-words text-danger-ink selectable">
            {t('play.modloader.lastFailed', { error: message })}
        </p>
    );
}

/** Mod loader (UE4SS) card for the Play screen, wired to commands and jobs. */
export function ModloaderPanel({ game }: { game: ManagedGame }) {
    const { t } = useI18n();
    const jobs = useJobs();
    const [configOpen, setConfigOpen] = useState(false);
    const install = useCommandMutation('modloader.install');
    const uninstall = useCommandMutation('modloader.uninstall', { successToast: t('settings.modloader.uninstalled') });
    const reveal = useCommandMutation('app.reveal');

    // Only the result of an install for this game counts.
    const startedJobId = install.variables?.gameId === game.id ? (install.data?.jobId ?? null) : null;
    const jobSeen = !!startedJobId && (jobs.data ?? []).some((job) => job.id === startedJobId);
    const { reset: resetInstall } = install;
    // Once the job is in the list, the list is the source of truth (it may later be dismissed).
    useEffect(() => {
        if (jobSeen) resetInstall();
    }, [jobSeen, resetInstall]);

    const view = modloaderView({ game, jobs: jobs.data ?? [], starting: install.isPending, startedJobId: jobSeen ? null : startedJobId });

    const onReinstall = async () => {
        const ok = await confirm({
            title: t('play.modloader.reinstallTitle', { name: game.name }),
            description: t('play.modloader.reinstallBody'),
            confirmLabel: t('play.modloader.reinstall'),
        });
        if (ok) install.mutate({ gameId: game.id });
    };

    const onUninstall = async () => {
        const ok = await confirm({
            title: t('settings.modloader.uninstallTitle', { name: game.name }),
            description: t('settings.modloader.uninstallBody'),
            confirmLabel: t('settings.modloader.uninstall'),
            tone: 'danger',
        });
        if (ok) uninstall.mutate({ gameId: game.id });
    };

    return (
        <>
            <ModloaderPanelView
                game={game}
                view={view}
                onInstall={() => install.mutate({ gameId: game.id })}
                onReinstall={() => void onReinstall()}
                onUninstall={() => void onUninstall()}
                onConfigure={() => setConfigOpen(true)}
                onReveal={() => reveal.mutate({ target: { kind: 'ue4ss', gameId: game.id } })}
                onShowActivity={() => useUiStore.getState().setActivityOpen(true)}
                uninstalling={uninstall.isPending}
            />
            {configOpen ? <Ue4ssSettingsDialog game={game} open={configOpen} onOpenChange={setConfigOpen} /> : null}
        </>
    );
}
