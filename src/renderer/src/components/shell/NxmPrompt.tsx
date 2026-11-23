import { useState } from 'react';
import { Download, ShieldAlert } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import type { NxmRequest } from '@shared/types';
import { Badge, Button, Dialog, Skeleton, toast } from '@/components/ui';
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
                    {waiting > 0 ? <span className="mr-auto text-xs text-fg-muted">{t('nxm.queued', { count: waiting })}</span> : null}
                    <Button variant="ghost" onClick={onCancel}>
                        {t('nxm.dismiss')}
                    </Button>
                    <Button
                        variant="primary"
                        icon={Download}
                        disabled={!game || !game.valid}
                        loading={install.isPending}
                        onClick={() => game && install.mutate({ gameId: game.id, modId: request.modId, fileId: request.fileId, nxmToken: request.token })}
                    >
                        {t('nxm.install')}
                    </Button>
                </>
            }
        >
            <div className="flex flex-col gap-3">
                <div className="flex gap-3 rounded-lg border border-line bg-surface-2 p-3">
                    <div className="h-16 w-28 shrink-0 overflow-hidden rounded-md bg-surface-3">
                        {picture ? <img src={picture} alt="" referrerPolicy="no-referrer" className="size-full object-cover" /> : null}
                    </div>
                    <dl className="grid min-w-0 flex-1 grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                        <dt className="text-fg-muted">{t('nxm.mod')}</dt>
                        <dd className="min-w-0 font-medium">
                            {mod.isLoading ? <Skeleton className="h-4 w-40" /> : <PlainText text={mod.data?.name ?? `#${request.modId}`} lines={2} />}
                        </dd>
                        <dt className="text-fg-muted">{t('nxm.file')}</dt>
                        <dd className="min-w-0">
                            {files.isLoading ? (
                                <Skeleton className="h-4 w-48" />
                            ) : file ? (
                                <span className="flex flex-wrap items-center gap-1.5">
                                    <PlainText text={file.name} />
                                    <Badge>v{file.version}</Badge>
                                    <span className="text-xs text-fg-muted">{formatBytes(file.sizeBytes, locale)}</span>
                                </span>
                            ) : (
                                t('nxm.unknownFile', { id: request.fileId })
                            )}
                        </dd>
                    </dl>
                </div>
                <div>
                    <div className="mb-1.5 text-xs font-medium text-fg-muted">{t('nxm.game')}</div>
                    {game ? (
                        <div className="flex items-center gap-3 rounded-lg border border-line p-2">
                            <GameArt gameKey={game.gameKey} name={game.name} className="h-9 w-16 shrink-0 rounded" />
                            <span className="text-sm font-medium">{game.name}</span>
                        </div>
                    ) : (
                        <div className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
                            <p className="font-medium text-warning-ink">{t('nxm.noGame', { slug: request.gameSlug })}</p>
                            <p className="mt-0.5 text-xs text-fg-muted">{t('nxm.noGameHint')}</p>
                        </div>
                    )}
                </div>
                <p className="flex items-center gap-2 text-xs text-fg-muted">
                    <ShieldAlert className="size-3.5 shrink-0" aria-hidden />
                    {t('nxm.warn')}
                </p>
            </div>
        </Dialog>
    );
}
