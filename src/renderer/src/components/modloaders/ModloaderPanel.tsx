/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/modloaders/ModloaderPanel.tsx
* 
* Renders one mod loader row with its facts, explanation and action blocks for every loader state.
* 
*/
import { Fragment, useEffect, useState } from 'react';
import type { ManagedGame, ModloaderStatus, RevealTarget } from '@shared/types';
import { BlockButton, Facts, Panel, ProgressBar, Rule, confirm, toast } from '@/components/ui';
import { loaderAbout, loaderErrorText, loaderName, loaderShort } from '@/components/game/modloaders';
import type { LoaderFailure } from '@/components/game/modloaders';
import { openActivity, useAppInfo, useCommandMutation, useJobs } from '@/data';
import { useI18n } from '@/i18n';
import { errorMessage, isApiError } from '@/lib/api';
import { cn } from '@/lib/cn';
import { Ue4ssSettingsDialog } from '@/components/modloaders/Ue4ssSettingsDialog';
import { modloaderFacts, modloaderView } from './modloader-state';
import type { ModloaderView } from './modloader-state';

type HeadingTag = 'h2' | 'h3' | 'h4';

export interface ModloaderRowViewProps {
    game: Pick<ManagedGame, 'id' | 'name' | 'valid'>;
    view: ModloaderView;
    /** h2 when the row stands alone on Play, h3/h4 inside a titled list. */
    heading?: HeadingTag;
    onInstall: () => void;
    onReinstall: () => void;
    onUninstall: () => void;
    onConfigure: () => void;
    onReveal: () => void;
    onOpenNexus: () => void;
    onShowActivity: () => void;
    /** Installs one missing part (e.g. DNA's per-game profile). */
    onInstallPart?: (partId: string) => void;
    /** Opens a missing part's Nexus Mods page (accounts that need "Mod manager download"). */
    onOpenUrl?: (url: string) => void;
    uninstalling?: boolean;
    /** Shows the Steam launch option Proton needs before it loads UE4SS (Linux). */
    protonNote?: boolean;
}

/** What Proton needs in a game's Steam launch options to load UE4SS's dwmapi.dll proxy. */
export const PROTON_LAUNCH_OPTION = 'WINEDLLOVERRIDES="dwmapi=n,b" %command%';

function ProtonNote() {
    const { t } = useI18n();
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(PROTON_LAUNCH_OPTION);
            toast.success(t('common.copied'));
        } catch {
            toast.error(t('common.copyFailed'));
        }
    };
    return (
        <div className="mt-2 flex flex-col gap-2" data-proton-note>
            <p className="text-sm font-semibold text-warning-ink">{t('modloaders.proton.title')}</p>
            <p className="text-sm text-muted">{t('modloaders.proton.body')}</p>
            <div className="flex flex-wrap items-center gap-2">
                <code className="selectable rounded-md bg-inset px-2 py-1 text-sm text-heading">{PROTON_LAUNCH_OPTION}</code>
                <BlockButton size="xs" tooltip={t('tips.loaders.copyProton')} title={t('modloaders.proton.copy')} onClick={() => void copy()} />
            </div>
        </div>
    );
}

/**
 * One loader: title + facts line (+ a line of explanation) on the left, its blocks on the right.
 * Every state is driven by `view`; used on Play and in the managed-game dialog.
 */
export function ModloaderRowView({
    game,
    view,
    heading = 'h2',
    onInstall,
    onReinstall,
    onUninstall,
    onConfigure,
    onReveal,
    onOpenNexus,
    onShowActivity,
    onInstallPart,
    onOpenUrl,
    uninstalling,
    protonNote,
}: ModloaderRowViewProps) {
    const { t } = useI18n();
    const Heading = heading;
    const titleId = `modloader-${game.id}-${view.kind}`;
    const loader = loaderShort(t, view.kind);
    const failure = view.state === 'installing' ? null : view.failure;
    const nexusLink = view.state === 'installing' ? null : view.nexusLink;
    // The premium failure already says why; otherwise explain the detour to Nexus once.
    const nexusHint = nexusLink && failure?.code !== 'NEXUS_PREMIUM_REQUIRED';

    return (
        <section aria-labelledby={titleId} className="flex flex-wrap items-center gap-x-6 gap-y-3" data-loader={view.kind} data-state={view.state}>
            <div className="min-w-0 flex-1 basis-[300px]">
                <Heading id={titleId} className={heading === 'h2' ? 'umh-h2' : 'umh-h3 text-heading'}>
                    {loaderName(t, view.kind)}
                </Heading>
                <Facts parts={modloaderFacts(view, t)} className="mt-0.5 tabular" aria-live={view.state === 'installing' ? 'polite' : undefined} />
                {view.state === 'notInstalled' ? <p className="mt-0.5 text-sm text-muted">{loaderAbout(t, view.kind)}</p> : null}
                {view.state === 'installed' && view.external ? <p className="mt-0.5 text-sm text-muted">{t(view.unlisted ? 'modloaders.unlistedBody' : 'modloaders.externalBody')}</p> : null}
                {nexusHint ? <p className="mt-0.5 text-sm text-muted">{t('modloaders.nexusHint')}</p> : null}
                {view.state === 'installed' && view.missingParts?.length ? (
                    <div className="mt-2 flex flex-col gap-2" data-missing-parts>
                        <p className="text-sm font-semibold text-warning-ink">{t('modloaders.parts.missing', { loader, parts: view.missingParts.map((p) => p.name).join(', ') })}</p>
                        <div className="flex flex-wrap gap-2">
                            {view.missingParts.map((part) =>
                                part.needsNexusLink && part.nexusUrl ? (
                                    <BlockButton
                                        key={part.id}
                                        size="xs"
                                        variant="primary"
                                        tooltip={t('tips.loaders.partNexus', { part: part.name })} title={t('modloaders.parts.getOnNexus', { part: part.name })}
                                        onClick={() => (part.nexusUrl ? onOpenUrl?.(part.nexusUrl) : undefined)}
                                        disabled={!game.valid}
                                    />
                                ) : (
                                    <BlockButton
                                        key={part.id}
                                        size="xs"
                                        variant="primary"
                                        tooltip={t('tips.loaders.partInstall', { part: part.name, loader })} title={t('modloaders.parts.install', { part: part.name })}
                                        onClick={() => onInstallPart?.(part.id)}
                                        disabled={!game.valid}
                                    />
                                ),
                            )}
                        </div>
                        {view.missingParts.some((p) => p.needsNexusLink && p.nexusUrl) ? <p className="text-sm text-muted">{t('modloaders.nexusHint')}</p> : null}
                    </div>
                ) : null}
                {protonNote && view.kind === 'ue4ss' && view.state === 'installed' ? <ProtonNote /> : null}
                {view.state === 'installing' ? (
                    <ProgressBar className="mt-2.5" value={view.job && view.job.state === 'running' ? view.job.progress : null} label={t('modloaders.installing')} />
                ) : null}
                {failure ? (
                    <p role="alert" className="selectable mt-1 text-sm break-words text-danger-ink">
                        {loaderErrorText(failure, t)}
                    </p>
                ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-3">
                {view.state === 'notInstalled' ? (
                    nexusLink ? (
                        <BlockButton
                            variant={view.required ? 'primary' : 'default'}
                            tooltip={t('tips.loaders.getOnNexus')} title={t('modloaders.getOnNexus')}
                            subtitle={t('modloaders.getOnNexusSub')}
                            onClick={onOpenNexus}
                            disabled={!game.valid}
                        />
                    ) : (
                        <BlockButton
                            variant={view.required ? 'primary' : 'default'}
                            tooltip={t('tips.loaders.install', { loader })} title={t('modloaders.install', { loader })}
                            subtitle={t('modloaders.installSub')}
                            onClick={onInstall}
                            disabled={!game.valid}
                        />
                    )
                ) : view.state === 'installing' ? (
                    <BlockButton size="sm" tooltip={t('tips.loaders.activity')} title={t('activity.open')} onClick={onShowActivity} />
                ) : (
                    <>
                        {view.kind === 'ue4ss' ? <BlockButton size="sm" tooltip={t('tips.loaders.settings')} title={t('modloaders.settings')} onClick={onConfigure} disabled={!game.valid} /> : null}
                        <BlockButton size="sm" tooltip={t('tips.loaders.openFolder', { loader })} title={t('modloaders.openFolder')} onClick={onReveal} disabled={!game.valid} />
                        {view.unlisted ? null : nexusLink ? (
                            <BlockButton size="sm" tooltip={t('tips.loaders.getOnNexus')} title={t('modloaders.getOnNexus')} onClick={onOpenNexus} disabled={!game.valid} />
                        ) : (
                            <BlockButton size="sm" tooltip={t('tips.loaders.reinstall', { loader })} title={t('modloaders.reinstall')} onClick={onReinstall} disabled={!game.valid} />
                        )}
                        <BlockButton size="sm" tooltip={t('tips.loaders.uninstall', { loader })} title={t('modloaders.uninstall')} onClick={onUninstall} loading={uninstalling} disabled={view.external || !game.valid} />
                    </>
                )}
            </div>
        </section>
    );
}

function failureOf(error: unknown): LoaderFailure | null {
    if (!error) return null;
    if (isApiError(error)) return error.code === 'CANCELLED' ? null : { code: error.code, message: error.message };
    return { code: 'INTERNAL', message: errorMessage(error) };
}

/** One loader row wired to commands and jobs. */
export function ModloaderRow({ game, status, heading }: { game: ManagedGame; status: ModloaderStatus; heading?: HeadingTag }) {
    const { t } = useI18n();
    const jobs = useJobs();
    const [configOpen, setConfigOpen] = useState(false);
    const { kind } = status;
    const loader = loaderShort(t, kind);
    const install = useCommandMutation('modloader.install', { errorToast: false });
    const uninstall = useCommandMutation('modloader.uninstall', {
        errorToast: false,
        successToast: t('modloaders.uninstalled', { loader }),
        onError: (error) => {
            const failure = failureOf(error);
            if (failure) toast.error(failure.code === 'IO' ? t('modloaders.errors.io') : failure.message);
        },
    });
    const reveal = useCommandMutation('app.reveal');
    const onLinux = useAppInfo().data?.platform === 'linux';
    const openExternal = useCommandMutation('app.openExternal');

    // Only the result of an install for this game counts.
    const mine = install.variables?.gameId === game.id;
    const startedJobId = mine ? (install.data?.jobId ?? null) : null;
    const jobSeen = !!startedJobId && (jobs.data ?? []).some((job) => job.id === startedJobId);
    const { reset: resetInstall } = install;
    // Once the job is in the list, the list is the source of truth (it may later be dismissed).
    useEffect(() => {
        if (jobSeen) resetInstall();
    }, [jobSeen, resetInstall]);

    const view = modloaderView({
        game,
        status,
        jobs: jobs.data ?? [],
        starting: mine && install.isPending,
        startedJobId: jobSeen ? null : startedJobId,
        commandError: mine ? failureOf(install.error) : null,
    });

    const onInstall = async () => {
        if (kind === 'dna') {
            const ok = await confirm({
                title: t('modloaders.dnaInstall.title', { game: game.name }),
                description: t('modloaders.dnaInstall.body'),
                confirmLabel: t('modloaders.dnaInstall.confirm'),
            });
            if (!ok) return;
        }
        install.mutate({ gameId: game.id, kind });
    };

    const onReinstall = async () => {
        const ok = await confirm({
            title: t('modloaders.reinstallTitle', { loader, game: game.name }),
            description: t('modloaders.reinstallBody', { loader }),
            confirmLabel: t('modloaders.reinstall'),
        });
        if (ok) install.mutate({ gameId: game.id, kind });
    };

    const onUninstall = async () => {
        const ok = await confirm({
            title: t('modloaders.uninstallTitle', { loader, game: game.name }),
            description: t(`modloaders.uninstallBody.${kind}`),
            confirmLabel: t('modloaders.uninstall'),
            tone: 'danger',
        });
        if (ok) uninstall.mutate({ gameId: game.id, kind });
    };

    const nexusLink = view.state === 'installing' ? null : view.nexusLink;
    const revealTarget: RevealTarget = { kind, gameId: game.id };

    return (
        <>
            <ModloaderRowView
                game={game}
                view={view}
                heading={heading}
                onInstall={() => void onInstall()}
                onReinstall={() => void onReinstall()}
                onUninstall={() => void onUninstall()}
                onConfigure={() => setConfigOpen(true)}
                onReveal={() => reveal.mutate({ target: revealTarget })}
                onOpenNexus={() => (nexusLink ? openExternal.mutate({ url: nexusLink }) : undefined)}
                onInstallPart={(part) => install.mutate({ gameId: game.id, kind, part })}
                onOpenUrl={(url) => openExternal.mutate({ url })}
                onShowActivity={openActivity}
                uninstalling={uninstall.isPending}
                protonNote={onLinux}
            />
            {configOpen ? <Ue4ssSettingsDialog game={game} open={configOpen} onOpenChange={setConfigOpen} /> : null}
        </>
    );
}

/**
 * Every loader the game supports, in its order. One loader is a single row with its own title;
 * two get a "Mod Loaders" heading and a rule between them. `heading` is the level of the rows.
 */
export function ModloaderList({ game, heading = 'h3', className }: { game: ManagedGame; heading?: HeadingTag; className?: string }) {
    return (
        <div className={cn('flex flex-col gap-4', className)}>
            {game.modloaders.map((status, index) => (
                <Fragment key={`${game.id}:${status.kind}`}>
                    {index > 0 ? <Rule /> : null}
                    <ModloaderRow game={game} status={status} heading={heading} />
                </Fragment>
            ))}
        </div>
    );
}

/** The Play screen's loader panel under the three blocks; hidden when the game supports none. */
export function ModloadersPanel({ game }: { game: ManagedGame }) {
    const { t } = useI18n();
    const [first] = game.modloaders;
    if (!first) return null;
    if (game.modloaders.length === 1) {
        return (
            <Panel padding="md">
                <ModloaderRow key={`${game.id}:${first.kind}`} game={game} status={first} heading="h2" />
            </Panel>
        );
    }
    return (
        <Panel asChild padding="md" className="flex flex-col gap-3">
            <section aria-labelledby="modloaders-title">
                <h2 id="modloaders-title" className="umh-h2">
                    {t('modloaders.title')}
                </h2>
                <Rule />
                <ModloaderList game={game} />
            </section>
        </Panel>
    );
}
