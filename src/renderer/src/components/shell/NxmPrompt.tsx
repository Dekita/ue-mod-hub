import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { NxmRequest } from '@shared/types';
import { BlockButton, Dialog, Frame, Inset, Skeleton, toast } from '@/components/ui';
import { PlainText } from '@/components/safe';
import { GameArt } from '@/components/game/GameArt';
import { skipToken, useCommandMutation, useCommandQuery, useGames, useNxmStore, useUiStore } from '@/data';
import { safeImageUrl } from '@/lib/safe-url';
import { formatBytes } from '@/lib/format';
import { useI18n } from '@/i18n';

/** Asks before acting on an nxm:// link. Nothing is downloaded until the user confirms. */
export function NxmPrompt() {
    const request = useNxmStore((s) => s.queue[0]);
    const waiting = useNxmStore((s) => s.queue.length - 1);
    if (!request) return null;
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
                    <BlockButton size="sm" className="min-w-[150px]" title={t('nxm.dismiss')} onClick={onCancel} />
                    <BlockButton
                        size="sm"
                        variant="accent"
                        className="min-w-[190px]"
                        title={t('nxm.install')}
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
                    <dl className="grid min-w-0 flex-1 grid-cols-[auto_1fr] content-center gap-x-4 gap-y-1">
                        <dt className="text-muted">{t('nxm.mod')}</dt>
                        <dd className="min-w-0 font-extrabold text-name">
                            {mod.isLoading ? <Skeleton className="h-5 w-40" /> : <PlainText text={mod.data?.name ?? `#${request.modId}`} lines={2} />}
                        </dd>
                        <dt className="text-muted">{t('nxm.file')}</dt>
                        <dd className="min-w-0">
                            {files.isLoading ? (
                                <Skeleton className="h-5 w-48" />
                            ) : file ? (
                                <span>
                                    <PlainText text={file.name} />
                                    <span className="text-muted">
                                        {' · '}v{file.version}
                                        {' · '}
                                        {formatBytes(file.sizeBytes, locale)}
                                    </span>
                                </span>
                            ) : (
                                t('nxm.unknownFile', { id: request.fileId })
                            )}
                        </dd>
                    </dl>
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
