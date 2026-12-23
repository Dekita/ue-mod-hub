/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/CollectionList.tsx
*
* The collections saved for one game, as rows: update one, switch to it, and (on the Collections
* page) a quiet line under it to save it to a file, copy it, publish it or delete it. Shared by the Collections tab and the quick dialog on the
* Installed tab, so both show the same list and switch the same way.
*
* Switching only turns installed mods on and off when every mod of the collection is installed.
* When one is missing, main changes nothing and sends the plan: the preview opens instead.
*
*/
import { useState } from 'react';
import type { CollectionPlan, ManagedGame, SavedCollection } from '@shared/types';
import { BlockButton, EmptyState, ErrorState, Inset, Skeleton, confirm, toast } from '@/components/ui';
import { PlainText, openExternal } from '@/components/safe';
import { stripBidiControls } from '@/components/safe/entities';
import { queryKeys, useCommandMutation, useCommandQuery } from '@/data';
import { useI18n } from '@/i18n';
import { formatDate } from '@/lib/format';
import { PlanDialog } from './PlanDialog';
import { usePublishCollection } from './PublishCollection';

const collectionsKey = [queryKeys.all('mods.collections')];

/** Saving the game's mods as they are now as a collection, asking first when that replaces one of the same name. */
export function useSaveCollection(game: ManagedGame, onSaved?: () => void) {
    const { t } = useI18n();
    const list = useCommandQuery('mods.collections', { gameId: game.id }).data ?? [];
    const mutation = useCommandMutation('mods.saveCollection', { invalidate: collectionsKey, successToast: (_r, args) => t('mods.collections.saved', { name: args.info.name.trim() }), onSuccess: onSaved });
    const replaces = (name: string): boolean => list.some((c) => c.info.name.toLowerCase() === name.trim().toLowerCase());
    const save = async (info: { name: string; description?: string; author?: string; version?: string }): Promise<void> => {
        const name = info.name.trim();
        if (!name) return;
        if (replaces(name)) {
            const ok = await confirm({ title: t('mods.collections.replaceTitle', { name }), description: t('mods.collections.replaceBody'), confirmLabel: t('mods.collections.replace') });
            if (!ok) return;
        }
        mutation.mutate({ gameId: game.id, info: { ...info, name } });
    };
    return { save, replaces, isPending: mutation.isPending };
}

export interface CollectionListProps {
    game: ManagedGame;
    /** Also offer saving to a file and copying, and show what each collection says about itself. */
    share?: boolean;
    /** The game's mods were switched to a collection (at once, or its plan was handed to a job). */
    onSwitched?: () => void;
}

export function CollectionList({ game, share, onSwitched }: CollectionListProps) {
    const { t, locale } = useI18n();
    const collections = useCommandQuery('mods.collections', { gameId: game.id });
    const [plan, setPlan] = useState<CollectionPlan | null>(null);
    const [planOpen, setPlanOpen] = useState(false);
    const remove = useCommandMutation('mods.deleteCollection', { invalidate: collectionsKey });
    const update = useCommandMutation('mods.updateCollection', {
        invalidate: collectionsKey,
        onSuccess: (saved, args) => {
            const now = saved.find((c) => c.info.name.toLowerCase() === args.name.toLowerCase());
            if (!now) return;
            const summary = t('mods.collections.updated', { name: now.info.name, count: now.modCount });
            // What is on Nexus Mods is a copy made when it was published: it does not follow.
            toast.success(now.published ? `${summary} ${t('mods.collections.updatePublished')}` : summary);
        },
    });
    const saveFile = useCommandMutation('mods.saveCollectionToFile', { successToast: (saved) => (saved ? t('mods.collections.fileSaved') : null) });
    const copy = useCommandMutation('mods.exportCollection', {
        onSuccess: ({ json }) => {
            navigator.clipboard.writeText(json).then(
                () => toast.success(t('mods.collections.copied')),
                () => toast.error(t('common.copyFailed')),
            );
        },
    });
    const apply = useCommandMutation('mods.switchCollection', {
        invalidate: collectionsKey,
        onSuccess: (outcome, args) => {
            if ('plan' in outcome) {
                setPlan(outcome.plan);
                setPlanOpen(true);
                return;
            }
            const result = outcome.switched;
            const summary = t('mods.collections.applied', { name: args.name, on: result.switchedOn, off: result.switchedOff });
            if (result.failed.length > 0) toast.warning(`${summary} ${t('mods.collections.failed', { names: result.failed.join(', ') })}`);
            else if (result.missing > 0) toast.success(`${summary} ${t('mods.collections.missing', { count: result.missing })}`);
            else toast.success(summary);
            if (result.failed.length === 0) onSwitched?.();
        },
    });
    const list = collections.data ?? [];
    const publishing = usePublishCollection(game);

    const onDelete = async (name: string) => {
        const ok = await confirm({ title: t('mods.collections.deleteTitle', { name }), description: t('mods.collections.deleteBody'), confirmLabel: t('mods.collections.delete'), tone: 'danger' });
        if (ok) remove.mutate({ gameId: game.id, name });
    };

    const deleteButton = (name: string, variant?: 'ghost') => (
        <BlockButton size="xs" variant={variant} tooltip={t('tips.mods.deleteCollection')} title={t('mods.collections.delete')} disabled={apply.isPending} onClick={() => void onDelete(name)} />
    );

    /** "12 mods · 10 switched on · by Dekita · v1.2 · saved date", led by "In use now" for the one that matches the game. */
    const facts = (collection: SavedCollection): string => {
        const { author, version } = collection.info;
        return [
            collection.active ? t('mods.collections.current') : null,
            // Always the counts, in use or not: they are how the user sees that a save or an update took.
            t('mods.collections.count', { count: collection.modCount }),
            share && collection.enabledCount !== collection.modCount ? t('mods.collections.onCount', { count: collection.enabledCount }) : null,
            share && author ? t('mods.collections.by', { author: stripBidiControls(author) }) : null,
            // One installed from Nexus Mods says which revision it is, in place of a version.
            share && collection.nexus ? t('collections.fromNexus', { revision: collection.nexus.revision }) : share && version ? t('mods.collections.version', { version: stripBidiControls(version) }) : null,
            share && collection.localCount > 0 ? t('mods.collections.localOut', { count: collection.localCount }) : null,
            share && collection.published ? t('mods.collections.publishedRev', { revision: collection.published.revision }) : null,
            formatDate(collection.savedAt, locale),
        ]
            .filter(Boolean)
            .join(' · ');
    };

    return (
        <>
            {collections.isLoading ? (
                <Skeleton className="h-24 w-full" />
            ) : collections.isError ? (
                <Inset>
                    <ErrorState size="sm" error={collections.error} onRetry={() => void collections.refetch()} retrying={collections.isFetching} />
                </Inset>
            ) : list.length === 0 ? (
                <Inset>
                    <EmptyState size="sm" title={t('mods.collections.none')} description={t('mods.collections.noneHint')} />
                </Inset>
            ) : (
                <ul className="flex flex-col gap-2" aria-label={t('mods.collections.listLabel')}>
                    {list.map((collection) => {
                        const name = collection.info.name;
                        const switching = apply.isPending && apply.variables?.name === name;
                        return (
                            <li key={name} className="umh-card flex flex-col gap-2 px-3 py-2" data-active={collection.active || undefined}>
                                {/* What it is, with the two things done most on the right: bring it up to date, switch to it. */}
                                <div className="flex flex-wrap items-center gap-3">
                                    <div className="min-w-[12rem] flex-1">
                                        <PlainText text={name} lines={1} className="font-bold text-heading" />
                                        <p className="text-sm text-muted">{facts(collection)}</p>
                                        {share && collection.info.description ? <PlainText as="p" text={collection.info.description} lines={2} className="text-sm text-muted" /> : null}
                                    </div>
                                    {/* The collection in use is the mods as they are: there is nothing to bring up to date. */}
                                    <BlockButton
                                        size="xs"
                                        tooltip={t('tips.mods.updateCollection')}
                                        title={t('mods.collections.update')}
                                        disabled={collection.active || apply.isPending}
                                        loading={update.isPending && update.variables?.name === name}
                                        onClick={() => update.mutate({ gameId: game.id, name })}
                                    />
                                    {share ? null : deleteButton(name)}
                                    <BlockButton
                                        size="xs"
                                        variant={collection.active ? 'default' : 'primary'}
                                        tooltip={t('tips.mods.applyCollection')}
                                        title={t('mods.collections.apply')}
                                        disabled={collection.active || (apply.isPending && !switching)}
                                        loading={switching}
                                        onClick={() => apply.mutate({ gameId: game.id, name })}
                                    />
                                </div>
                                {/* Sharing and deleting are done now and then: a quiet line under the row, deleting apart at its end. */}
                                {share ? (
                                    <div className="-mx-1 flex flex-wrap items-center gap-1">
                                        <BlockButton
                                            size="xs"
                                            variant="ghost"
                                            tooltip={t('tips.mods.saveCollectionFile')}
                                            title={t('mods.collections.saveFile')}
                                            disabled={collection.shareCount === 0}
                                            loading={saveFile.isPending && saveFile.variables?.name === name}
                                            onClick={() => saveFile.mutate({ gameId: game.id, name })}
                                        />
                                        <BlockButton
                                            size="xs"
                                            variant="ghost"
                                            tooltip={t('tips.mods.copyCollection')}
                                            title={t('mods.collections.copy')}
                                            disabled={collection.shareCount === 0}
                                            loading={copy.isPending && copy.variables?.name === name}
                                            onClick={() => copy.mutate({ gameId: game.id, name })}
                                        />
                                        <BlockButton
                                            size="xs"
                                            variant="ghost"
                                            tooltip={t(collection.published ? 'tips.mods.publishRevision' : 'tips.mods.publishCollection')}
                                            title={t(collection.published ? 'mods.collections.publishRevision' : 'mods.collections.publish')}
                                            disabled={collection.shareCount === 0}
                                            loading={publishing.busy(name)}
                                            onClick={() => publishing.publish(name)}
                                        />
                                        {collection.published ? (
                                            <BlockButton size="xs" variant="ghost" tooltip={t('tips.mods.openPublished')} title={t('mods.collections.openPublished')} onClick={() => void openExternal(collection.published?.url ?? '')} />
                                        ) : null}
                                        <span className="flex-1" />
                                        {deleteButton(name, 'ghost')}
                                    </div>
                                ) : null}
                            </li>
                        );
                    })}
                </ul>
            )}
            <PlanDialog plan={plan} open={planOpen} onOpenChange={setPlanOpen} onApplied={onSwitched} />
        </>
    );
}
