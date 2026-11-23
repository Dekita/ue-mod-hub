import { useEffect, useState } from 'react';
import type { ManagedGame } from '@shared/types';
import { BlockButton, Facts, Panel, ProgressBar, confirm } from '@/components/ui';
import type { FactPart } from '@/components/ui';
import { useCommandMutation, useJobs, useUiStore } from '@/data';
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

/**
 * The compact UE4SS row under the Play blocks: title + one facts line on the left, the relevant
 * blocks on the right. Every state is driven by `view`.
 */
export function ModloaderPanelView({ game, view, onInstall, onReinstall, onUninstall, onConfigure, onReveal, onShowActivity, uninstalling }: ModloaderPanelViewProps) {
    const { t } = useI18n();
    if (view.kind === 'hidden') return null;

    let facts: FactPart[];
    if (view.kind === 'notInstalled') {
        facts = [
            view.required ? { em: t('play.modloader.notInstalled') } : t('play.modloader.notInstalled'),
            view.required ? t('play.modloader.requiredBody', { game: game.name }) : t('play.modloader.optionalBody', { game: game.name }),
        ];
    } else if (view.kind === 'installing') {
        const running = view.job?.state === 'running' ? view.job : null;
        facts = [
            { em: view.reinstall ? t('play.modloader.reinstalling') : t('play.modloader.installing') },
            !view.job ? t('play.modloader.starting') : view.job.state === 'queued' ? t('activity.queued') : (view.job.detail ?? null),
            running && running.progress !== null ? <span className="tabular">{Math.round(running.progress * 100)}%</span> : null,
        ];
    } else {
        facts = [
            { em: t('play.modloader.installed') },
            view.version ?? t('common.unknown'),
            view.channel ? t(`settings.modloader.channel.${view.channel}`) : t('common.unknown'),
            view.external ? t('play.modloader.external') : null,
        ];
    }
    const lastError = view.kind === 'installing' ? null : view.lastError;

    return (
        <Panel asChild className="flex flex-wrap items-center gap-x-6 gap-y-3 px-5 py-4" data-state={view.kind}>
            <section aria-labelledby="modloader-title">
                <div className="min-w-0 flex-1 basis-[300px]">
                    <h2 id="modloader-title" className="umh-h2">
                        {t('play.modloader.title')}
                    </h2>
                    <Facts parts={facts} className="mt-0.5" aria-live={view.kind === 'installing' ? 'polite' : undefined} />
                    {view.kind === 'installed' && view.external ? <p className="mt-0.5 text-sm text-muted">{t('play.modloader.externalBody')}</p> : null}
                    {view.kind === 'installing' ? (
                        <ProgressBar
                            className="mt-2.5"
                            value={view.job && view.job.state === 'running' ? view.job.progress : null}
                            label={t('play.modloader.installing')}
                        />
                    ) : null}
                    {lastError ? (
                        <p role="alert" className="selectable mt-1 text-sm break-words text-danger-ink">
                            {t('play.modloader.lastFailed', { error: lastError })}
                        </p>
                    ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-3">
                    {view.kind === 'notInstalled' ? (
                        <BlockButton
                            variant={view.required ? 'primary' : 'default'}
                            title={t('settings.modloader.install')}
                            subtitle={t('play.modloader.installSub')}
                            onClick={onInstall}
                            disabled={!game.valid}
                        />
                    ) : view.kind === 'installing' ? (
                        <BlockButton size="sm" title={t('activity.open')} onClick={onShowActivity} />
                    ) : (
                        <>
                            <BlockButton size="sm" title={t('play.modloader.settings')} onClick={onConfigure} disabled={!game.valid} />
                            <BlockButton size="sm" title={t('common.openFolder')} onClick={onReveal} disabled={!game.valid} />
                            <BlockButton size="sm" title={t('play.modloader.reinstall')} onClick={onReinstall} disabled={!game.valid} />
                            <BlockButton
                                size="sm"
                                title={t('settings.modloader.uninstall')}
                                onClick={onUninstall}
                                loading={uninstalling}
                                disabled={view.external || !game.valid}
                            />
                        </>
                    )}
                </div>
            </section>
        </Panel>
    );
}

/** Mod loader (UE4SS) row for the Play screen, wired to commands and jobs. */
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
