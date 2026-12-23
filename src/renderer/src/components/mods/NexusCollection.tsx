/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/NexusCollection.tsx
*
* A collection published on Nexus Mods, as the app shows it before its preview: what it is (picture,
* name, author, how many mods and how big, its summary), and the dialog the browse list opens for
* one, which leads into the same preview a collection file gets.
*
* Shared by the Collections page's browse tab and the prompt for a collection's nxm link.
*
*/
import { useState } from 'react';
import type { CollectionPlan, ManagedGame, NexusCollection, NexusCollectionRevision } from '@shared/types';
import { BlockButton, Dialog, ErrorState, Facts, Inset, Skeleton } from '@/components/ui';
import { PlainText, openExternal } from '@/components/safe';
import { skipToken, useCommandMutation, useCommandQuery } from '@/data';
import { formatBytes, formatCompact } from '@/lib/format';
import { useI18n } from '@/i18n';
import { ModArt } from './ModArt';
import { PlanDialog } from './PlanDialog';

/** Planning a Nexus collection for a game: the preview's plan arrives through `onPlan`. Nothing is downloaded by it. */
export function useNexusCollectionPlan(onPlan: (plan: CollectionPlan) => void) {
    return useCommandMutation('mods.planCollection', { onSuccess: (plan) => (plan ? onPlan(plan) : undefined) });
}

export interface NexusCollectionAboutProps {
    /** What is known before the revision has loaded (a browse card), if anything. */
    summary: NexusCollection | null;
    revision: NexusCollectionRevision | undefined;
    loading: boolean;
    /** Shown in place of the name while nothing is known. */
    fallbackName: string;
}

/**
 * Picture, name, author, the facts line and the summary. Text from Nexus is shown as plain text, and
 * an adult collection is marked as one in its facts line, as an adult mod is.
 */
export function NexusCollectionAbout({ summary, revision, loading, fallbackName }: NexusCollectionAboutProps) {
    const { t, locale } = useI18n();
    const about = revision?.collection ?? summary;
    const optional = revision?.mods.filter((mod) => mod.optional).length ?? 0;
    return (
        <div className="flex flex-col gap-4">
            <div className="flex gap-4">
                <ModArt url={about?.thumbnailUrl ?? about?.tileUrl} className="umh-frame m-[3px] h-20 w-36 shrink-0" />
                <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
                    <div className="min-w-0 text-[1rem] leading-tight font-extrabold text-name">{about ? <PlainText text={about.name} lines={2} /> : loading ? <Skeleton className="h-5 w-40" /> : <PlainText text={fallbackName} lines={2} />}</div>
                    {about?.author ? <PlainText as="p" text={t('collections.details.by', { author: about.author })} lines={1} className="text-xs text-muted" /> : null}
                    <div className="mt-1 min-w-0">
                        {about ? (
                            <Facts
                                data-testid="collection-facts"
                                parts={[
                                    about.modCount ? { em: t('collections.details.mods', { count: about.modCount }) } : null,
                                    about.sizeBytes ? formatBytes(about.sizeBytes, locale) : null,
                                    about.revision ? t('collections.details.revision', { revision: about.revision }) : null,
                                    optional ? t('collections.details.optional', { count: optional }) : null,
                                    about.adult ? t('collections.details.adult') : null,
                                ]}
                            />
                        ) : loading ? (
                            <Skeleton className="h-5 w-48" />
                        ) : null}
                    </div>
                </div>
            </div>
            {about ? <PlainText as="p" text={about.summary || t('collections.details.noSummary')} preserveLines className="text-muted" /> : null}
        </div>
    );
}

export interface NexusCollectionDialogProps {
    game: ManagedGame;
    /** The collection picked in the list; null closes the dialog. */
    collection: NexusCollection | null;
    onClose: () => void;
    /** Its preview was applied (handed to a job). */
    onApplied?: () => void;
}

/**
 * The details of a collection picked while browsing: what it is, a way to its page on Nexus Mods,
 * and Preview Collection, which replaces this dialog with the plan preview.
 */
export function NexusCollectionDialog({ game, collection, onClose, onApplied }: NexusCollectionDialogProps) {
    const { t, locale } = useI18n();
    const [plan, setPlan] = useState<CollectionPlan | null>(null);
    const revision = useCommandQuery('nexus.collection', collection ? { gameSlug: collection.gameSlug, slug: collection.slug, revision: collection.revision } : skipToken, { retry: false });
    const preview = useNexusCollectionPlan(setPlan);
    if (plan) {
        return (
            <PlanDialog
                plan={plan}
                open
                onOpenChange={(open) => {
                    if (open) return;
                    setPlan(null);
                    onClose();
                }}
                onApplied={onApplied}
            />
        );
    }
    if (!collection) return null;
    return (
        <Dialog
            open
            onOpenChange={(open) => (open ? undefined : onClose())}
            dismissible={!preview.isPending}
            size="md"
            title={<PlainText text={collection.name} />}
            description={t('collections.browse.cardMeta', { downloads: formatCompact(collection.downloads, locale), endorsements: formatCompact(collection.endorsements, locale) })}
            footer={
                <>
                    <BlockButton size="md" tooltip={t('tips.mods.viewCollection')} title={t('collections.details.view')} subtitle={t('collections.details.viewSub')} onClick={() => void openExternal(collection.url)} />
                    <BlockButton
                        size="md"
                        variant="accent"
                        tooltip={t('tips.mods.previewNexusCollection')}
                        title={t('collections.details.preview')}
                        subtitle={t('collections.details.previewSub')}
                        loading={preview.isPending}
                        disabled={!game.valid || revision.isError}
                        onClick={() => preview.mutate({ gameId: game.id, source: { kind: 'nexus', slug: collection.slug, revision: collection.revision } })}
                    />
                </>
            }
        >
            <div className="flex flex-col gap-4">
                <NexusCollectionAbout summary={collection} revision={revision.data} loading={revision.isLoading} fallbackName={collection.name} />
                {revision.isError ? (
                    <Inset>
                        <ErrorState size="sm" error={revision.error} onRetry={() => void revision.refetch()} retrying={revision.isFetching} />
                    </Inset>
                ) : null}
            </div>
        </Dialog>
    );
}
