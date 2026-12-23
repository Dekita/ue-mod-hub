/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/shell/NxmCollectionDialog.tsx
*
* The prompt for an nxm link to a collection on Nexus Mods: which collection (name, author, how many
* mods, how big, its summary), the game it is for, and Preview Collection. The preview is the one a
* collection file gets, opened over whatever page the user is on: nothing is downloaded before it
* is applied there.
*
*/
import { useState } from 'react';
import type { CollectionPlan, NxmRequest } from '@shared/types';
import { BlockButton, ErrorState, Inset } from '@/components/ui';
import { GameArt } from '@/components/game/GameArt';
import { gameDisplayName } from '@/components/game/labels';
import { NexusCollectionAbout, useNexusCollectionPlan } from '@/components/mods/NexusCollection';
import { PlanDialog } from '@/components/mods/PlanDialog';
import { invokeCommand, queryKeys, useCommandQuery, useGames } from '@/data';
import { useQueryClient } from '@tanstack/react-query';
import { useI18n } from '@/i18n';
import { NxmDialogShell, useNxmLink } from './NxmDialogShell';

export function NxmCollectionDialog({ request, collection, waiting }: { request: NxmRequest; collection: NonNullable<NxmRequest['collection']>; waiting: number }) {
    const { t } = useI18n();
    const queryClient = useQueryClient();
    const { close, cancel: onCancel } = useNxmLink(request);
    const game = (useGames().data ?? []).find((g) => g.id === request.gameId) ?? null;
    const revision = useCommandQuery('nexus.collection', { gameSlug: request.gameSlug, slug: collection.slug, revision: collection.revision }, { retry: false });
    const [plan, setPlan] = useState<CollectionPlan | null>(null);
    const preview = useNexusCollectionPlan((next) => {
        // The link has done its part: main forgets it, and the prompt stays only as the preview.
        invokeCommand('nxm.dismiss', { token: request.token }).catch(() => undefined);
        setPlan(next);
    });

    if (plan) {
        return <PlanDialog plan={plan} open onOpenChange={(open) => (open ? undefined : close())} onApplied={() => void queryClient.invalidateQueries({ queryKey: queryKeys.all('mods.collections') })} />;
    }

    return (
        <NxmDialogShell
            title={t('collections.nxm.title')}
            description={t('collections.nxm.body')}
            waiting={waiting}
            busy={preview.isPending}
            onCancel={onCancel}
            actions={
                <BlockButton
                    size="md"
                    variant="accent"
                    tooltip={t('tips.mods.previewNexusCollection')}
                    title={t('collections.details.preview')}
                    subtitle={game ? t('collections.nxm.previewSub', { game: gameDisplayName(game, t) }) : t('collections.nxm.previewNoGame')}
                    disabled={!game || !game.valid || revision.isError}
                    loading={preview.isPending}
                    onClick={() => game && preview.mutate({ gameId: game.id, source: { kind: 'nexus', slug: collection.slug, revision: revision.data?.revision ?? collection.revision } })}
                />
            }
        >
            <div className="flex flex-col gap-4">
                <NexusCollectionAbout summary={null} revision={revision.data} loading={revision.isLoading} fallbackName={t('collections.nxm.unknown', { slug: collection.slug })} />
                {revision.isError ? (
                    <Inset>
                        <ErrorState size="sm" error={revision.error} onRetry={() => void revision.refetch()} retrying={revision.isFetching} />
                    </Inset>
                ) : null}
                <div>
                    <div className="mb-1.5 font-bold text-heading">{t('nxm.game')}</div>
                    {game ? (
                        <Inset className="flex items-center gap-3 px-3 py-2">
                            <GameArt gameKey={game.gameKey} name={game.name} className="h-[30px] w-[54px] shrink-0 rounded-[4px] border-2 border-edge" />
                            <span className="font-semibold">{gameDisplayName(game, t)}</span>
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
        </NxmDialogShell>
    );
}
