import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ModloaderKind, NxmRequest } from '@shared/types';
import { BlockButton, Dialog, Facts, Frame, Inset, Skeleton, toast } from '@/components/ui';
import { PlainText } from '@/components/safe';
import { GameArt } from '@/components/game/GameArt';
import { loaderAbout, loaderErrorText, loaderName, loaderShort, loaderStatus } from '@/components/game/modloaders';
import { useLoaderJobs } from '@/components/play/modloader-jobs';
import { errorMessage, isApiError } from '@/lib/api';
import { skipToken, useCommandMutation, useCommandQuery, useGames, useNxmStore, useUiStore } from '@/data';
import { safeImageUrl } from '@/lib/safe-url';
import { formatBytes } from '@/lib/format';
import { useI18n } from '@/i18n';

/** Asks before acting on an nxm:// link. Nothing is downloaded until the user confirms. */
export function NxmPrompt() {
    const request = useNxmStore((s) => s.queue[0]);
    const waiting = useNxmStore((s) => s.queue.length - 1);
    if (!request) return null;
    if (request.modloaderKind) return <NxmLoaderDialog key={request.token} request={request} kind={request.modloaderKind} waiting={waiting} />;
    return <NxmDialog key={request.token} request={request} waiting={waiting} />;
}

function NxmDialog({ request, waiting }: { request: NxmRequest; waiting: number }) {
    const { t, locale } = useI18n();
    const queryClient = useQueryClient();
    const remove = useNxmStore((s) => s.remove);
    const [open, setOpen] = useState(true);
    const game = (useGames().data ?? []).find((g) => g.id === request.gameId) ?? null;
    const target = game ? { gameId: game.id, modId: request.modId } : skipToken;
    const mod = useCommandQuery('nexus.mod', target, { retry: false });
    const files = useCommandQuery('nexus.files', target, { retry: false });
    const file = files.data?.find((f) => f.fileId === request.fileId);

    const dismiss = useCommandMutation('nxm.dismiss', { errorToast: false });
    const install = useCommandMutation('mods.installNexus', {
        onSuccess: () => {
            toast.info(t('nxm.started'), { action: { label: t('activity.open'), onClick: () => useUiStore.getState().setActivityOpen(true) } });
            void queryClient.invalidateQueries({ queryKey: ['cmd', 'nxm.pending'] });
            close();
        },
    });

    function close() {
        setOpen(false);
        remove(request.token);
    }

    const onCancel = () => {
        dismiss.mutate({ token: request.token });
        close();
    };

    const picture = mod.data?.pictureUrl ? safeImageUrl(mod.data.pictureUrl) : null;

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => (next ? undefined : onCancel())}
            title={t('nxm.title')}
            description={t('nxm.body')}
            size="md"
            footer={
                <>
                    {waiting > 0 ? <span className="mr-auto pl-3 text-sm text-muted">{t('nxm.queued', { count: waiting })}</span> : null}
                    <BlockButton size="sm" className="min-w-[150px]" title={t('nxm.dismiss')} subtitle={t('nxm.dismissSub')} onClick={onCancel} />
                    <BlockButton
                        size="sm"
                        variant="accent"
                        className="min-w-[210px]"
                        title={t('nxm.install')}
                        subtitle={game ? t('nxm.installSub', { game: game.name }) : t('nxm.installNoGame')}
                        disabled={!game || !game.valid}
                        loading={install.isPending}
                        onClick={() => game && install.mutate({ gameId: game.id, modId: request.modId, fileId: request.fileId, nxmToken: request.token })}
                    />
                </>
            }
        >
            <div className="flex flex-col gap-4">
                <div className="flex gap-4">
                    {picture ? (
                        <Frame src={picture} referrerPolicy="no-referrer" frameClassName="m-[3px] h-20 w-36 shrink-0" />
                    ) : (
                        <span className="umh-frame m-[3px] h-20 w-36 shrink-0 bg-inset" />
                    )}
                    <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
                        <span className="sr-only">{t('nxm.mod')}</span>
                        <div className="min-w-0 text-[1rem] leading-tight font-extrabold text-name">
                            {mod.isLoading ? <Skeleton className="h-5 w-40" /> : <PlainText text={mod.data?.name ?? `#${request.modId}`} lines={2} />}
                        </div>
                        {mod.data ? <PlainText as="p" text={mod.data.author || mod.data.uploaderName} lines={1} className="text-xs text-muted" /> : null}
                        <span className="sr-only">{t('nxm.file')}</span>
                        <div className="mt-1 min-w-0">
                            {files.isLoading ? (
                                <Skeleton className="h-5 w-48" />
                            ) : file ? (
                                <Facts
                                    parts={[<PlainText key="name" text={file.name} className="font-bold text-text" />, file.version ? `v${file.version}` : null, formatBytes(file.sizeBytes, locale)]}
                                />
                            ) : (
                                <span className="text-muted">{t('nxm.unknownFile', { id: request.fileId })}</span>
                            )}
                        </div>
                    </div>
                </div>
                <div>
                    <div className="mb-1.5 font-bold text-heading">{t('nxm.game')}</div>
                    {game ? (
                        <Inset className="flex items-center gap-3 px-3 py-2">
                            <GameArt gameKey={game.gameKey} name={game.name} className="h-[30px] w-[54px] shrink-0 rounded-[4px] border-2 border-edge" />
                            <span className="font-semibold">{game.name}</span>
                        </Inset>
                    ) : (
                        <Inset className="border-warning-ink px-3.5 py-3">
                            <p className="font-bold text-warning-ink">{t('nxm.noGame', { slug: request.gameSlug })}</p>
                            <p className="mt-0.5 text-sm text-muted">{t('nxm.noGameHint')}</p>
                        </Inset>
                    )}
                </div>
                <p className="text-sm text-muted">{t('nxm.warn')}</p>
            </div>
        </Dialog>
    );
}

/**
 * An nxm link for a mod loader release ("Mod manager download" on the loader's Nexus page).
 * Says which game it goes into and what is there now; nothing happens until the user confirms.
 */
export function NxmLoaderDialog({ request, kind, waiting }: { request: NxmRequest; kind: ModloaderKind; waiting: number }) {
    const { t } = useI18n();
    const queryClient = useQueryClient();
    const remove = useNxmStore((s) => s.remove);
    const track = useLoaderJobs((s) => s.track);
    const [open, setOpen] = useState(true);
    const game = (useGames().data ?? []).find((g) => g.id === request.gameId) ?? null;
    const status = loaderStatus(game, kind);
    const name = loaderName(t, kind);
    const loader = loaderShort(t, kind);

    const dismiss = useCommandMutation('nxm.dismiss', { errorToast: false });
    const install = useCommandMutation('modloader.install', {
        errorToast: false,
        onSuccess: (ref) => {
            track(ref.jobId, kind);
            toast.info(t('nxm.started'), { action: { label: t('activity.open'), onClick: () => useUiStore.getState().setActivityOpen(true) } });
            void queryClient.invalidateQueries({ queryKey: ['cmd', 'nxm.pending'] });
            close();
        },
        onError: (error) => toast.error(isApiError(error) ? loaderErrorText({ code: error.code, message: error.message }, t) : errorMessage(error)),
    });

    function close() {
        setOpen(false);
        remove(request.token);
    }

    const onCancel = () => {
        dismiss.mutate({ token: request.token });
        close();
    };

    const current =
        status?.state === 'installed'
            ? [
                  { em: t('modloaders.installed') },
                  status.external ? t('modloaders.external') : (status.installedVersion ?? t('modloaders.unknownVersion')),
                  t('nxm.loader.replaces'),
              ]
            : [t('modloaders.notInstalled')];

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => (next ? undefined : onCancel())}
            title={game && status ? t('nxm.loader.title', { loader: name, game: game.name }) : t('nxm.loader.titleNoGame', { loader: name })}
            description={t('nxm.loader.body')}
            size="md"
            footer={
                <>
                    {waiting > 0 ? <span className="mr-auto pl-3 text-sm text-muted">{t('nxm.queued', { count: waiting })}</span> : null}
                    <BlockButton size="sm" className="min-w-[150px]" title={t('nxm.dismiss')} subtitle={t('nxm.dismissSub')} onClick={onCancel} />
                    {game && status ? (
                        <BlockButton
                            size="sm"
                            variant="accent"
                            className="min-w-[210px]"
                            title={t('nxm.loader.install', { loader })}
                            subtitle={t('nxm.loader.installSub', { game: game.name })}
                            disabled={!game.valid}
                            loading={install.isPending}
                            onClick={() => install.mutate({ gameId: game.id, kind, nxmToken: request.token })}
                        />
                    ) : null}
                </>
            }
        >
            <div className="flex flex-col gap-4" data-loader={kind}>
                <div>
                    <div className="mb-1.5 font-bold text-heading">{t('nxm.loader.loader')}</div>
                    <Inset className="px-3.5 py-3">
                        <p className="text-[1rem] leading-tight font-extrabold text-name">{name}</p>
                        <p className="mt-1 text-sm">{loaderAbout(t, kind)}</p>
                        <p className="mt-1 text-xs text-muted tabular">{t('nxm.loader.file', { file: String(request.fileId), mod: String(request.modId) })}</p>
                    </Inset>
                </div>
                <div>
                    <div className="mb-1.5 font-bold text-heading">{t('nxm.game')}</div>
                    {game && status ? (
                        <Inset className="flex items-center gap-3 px-3 py-2">
                            <GameArt gameKey={game.gameKey} name={game.name} className="h-[30px] w-[54px] shrink-0 rounded-[4px] border-2 border-edge" />
                            <div className="min-w-0">
                                <p className="font-semibold">{game.name}</p>
                                <Facts className="text-sm" parts={[t('nxm.loader.current', { loader }), ...current]} />
                            </div>
                        </Inset>
                    ) : (
                        <Inset className="border-warning-ink px-3.5 py-3">
                            <p className="font-bold text-warning-ink">{t('nxm.loader.noGame', { loader: name })}</p>
                            <p className="mt-0.5 text-sm text-muted">{t('nxm.loader.noGameHint')}</p>
                        </Inset>
                    )}
                </div>
                {game && status && kind === 'dna' ? <p className="text-sm">{t('modloaders.dnaInstall.body')}</p> : null}
                <p className="text-sm text-muted">{t('nxm.warn')}</p>
            </div>
        </Dialog>
    );
}
