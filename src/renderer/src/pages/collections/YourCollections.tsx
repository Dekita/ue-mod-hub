/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/collections/YourCollections.tsx
* 
* The Collections page's first tab: the game's saved collections (switch to one, share it as a file,
* delete it), saving the mods as they are now as a new one, and loading a collection from a file
* or pasted text through a reviewed plan.
* 
*/
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { COLLECTION_LIMITS } from '@shared/collections';
import type { CollectionPlan, ManagedGame } from '@shared/types';
import { BlockButton, Facts, Field, Heading, Input, Panel, Textarea } from '@/components/ui';
import { CollectionList, useSaveCollection } from '@/components/mods/CollectionList';
import { PlanDialog } from '@/components/mods/PlanDialog';
import { queryKeys, useCommandMutation, useCommandQuery } from '@/data';
import { useI18n } from '@/i18n';

/** The game's collections, a form that saves the current mods as one, and loading one (pasted or from a file) through a reviewed plan. */
export function YourCollections({ game }: { game: ManagedGame }) {
    const { t } = useI18n();
    const queryClient = useQueryClient();
    const [text, setText] = useState('');
    const [plan, setPlan] = useState<CollectionPlan | null>(null);
    const [planOpen, setPlanOpen] = useState(false);

    const showPlan = (next: CollectionPlan | null) => {
        if (!next) return;
        setPlan(next);
        setPlanOpen(true);
    };
    const planFromText = useCommandMutation('mods.planCollection', { onSuccess: showPlan });
    const planFromFile = useCommandMutation('mods.planCollection', { onSuccess: showPlan });
    const busy = planFromText.isPending || planFromFile.isPending;

    return (
        <div className="flex flex-col gap-[22px]">
            <Panel padding="md" className="flex flex-col gap-4">
                <div>
                    <Heading level={2}>{t('mods.collections.listTitle')}</Heading>
                    <p className="mt-1 text-muted">{t('mods.collections.listDesc', { game: game.name })}</p>
                </div>
                <CollectionList game={game} share />
            </Panel>

            <div className="grid grid-cols-2 gap-[22px] max-[1100px]:grid-cols-1">
                <NewCollection game={game} />

                <Panel padding="md" className="flex flex-col gap-4">
                    <div>
                        <Heading level={2}>{t('mods.collections.importTitle')}</Heading>
                        <p className="mt-1 text-muted">{t('mods.collections.importDesc')}</p>
                    </div>
                    <Field label={t('mods.collections.paste')} className="flex-1">
                        {(props) => (
                            <Textarea
                                {...props}
                                rows={6}
                                value={text}
                                onChange={(e) => setText(e.target.value)}
                                placeholder={t('mods.collections.pastePlaceholder')}
                                spellCheck={false}
                                className="font-mono text-sm"
                                maxLength={2_000_000}
                            />
                        )}
                    </Field>
                    <div className="grid grid-cols-2 gap-3">
                        <BlockButton
                            size="md"
                            tooltip={t('tips.mods.openCollection')}
                            title={t('mods.collections.openFile')}
                            subtitle={t('mods.collections.openFileSub')}
                            onClick={() => planFromFile.mutate({ gameId: game.id, source: { kind: 'file' } })}
                            loading={planFromFile.isPending}
                            disabled={busy}
                        />
                        <BlockButton
                            size="md"
                            variant="primary"
                            tooltip={t('tips.mods.previewCollection')}
                            title={t('mods.collections.preview')}
                            subtitle={t('mods.collections.previewSub')}
                            onClick={() => planFromText.mutate({ gameId: game.id, source: { kind: 'json', json: text.trim() } })}
                            loading={planFromText.isPending}
                            disabled={busy || text.trim().length === 0}
                        />
                    </div>
                </Panel>
            </div>

            {/* A collection that is applied is also kept among the game's collections. */}
            <PlanDialog plan={plan} open={planOpen} onOpenChange={setPlanOpen} onApplied={() => void queryClient.invalidateQueries({ queryKey: queryKeys.all('mods.collections') })} />
        </div>
    );
}

/** Name, author, version and description for the mods as they are now, saved as a collection. */
function NewCollection({ game }: { game: ManagedGame }) {
    const { t } = useI18n();
    const mods = useCommandQuery('mods.list', { gameId: game.id }).data ?? [];
    const account = useCommandQuery('nexus.state').data?.account?.name ?? '';
    const [name, setName] = useState('');
    // Null until the user types: the Nexus account's name stands in, and can be changed.
    const [author, setAuthor] = useState<string | null>(null);
    const [version, setVersion] = useState('1.0');
    const [description, setDescription] = useState('');
    const { save, replaces, isPending } = useSaveCollection(game, () => {
        setName('');
        setDescription('');
    });
    // A collection is the mods that are switched on.
    const onMods = mods.filter((m) => m.enabled);
    const offCount = mods.length - onMods.length;
    const localCount = onMods.filter((m) => !m.nexus).length;
    const replacing = replaces(name);

    return (
        <Panel padding="md" className="flex flex-col gap-4">
            <div>
                <Heading level={2}>{t('mods.collections.newTitle')}</Heading>
                <p className="mt-1 text-muted">{t('mods.collections.newDesc')}</p>
            </div>
            <Field label={t('mods.collections.name')}>
                {(props) => <Input {...props} value={name} onChange={(e) => setName(e.target.value)} maxLength={COLLECTION_LIMITS.name} placeholder={t('mods.collections.namePlaceholder')} />}
            </Field>
            <div className="grid grid-cols-2 gap-3">
                <Field label={t('mods.collections.author')}>
                    {(props) => <Input {...props} value={author ?? account} onChange={(e) => setAuthor(e.target.value)} maxLength={COLLECTION_LIMITS.author} placeholder={t('mods.collections.authorPlaceholder')} />}
                </Field>
                <Field label={t('mods.collections.versionLabel')}>
                    {(props) => <Input {...props} value={version} onChange={(e) => setVersion(e.target.value)} maxLength={COLLECTION_LIMITS.version} placeholder={t('mods.collections.versionPlaceholder')} />}
                </Field>
            </div>
            <Field label={t('mods.collections.description')} className="flex-1">
                {(props) => (
                    <Textarea {...props} rows={3} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={COLLECTION_LIMITS.description} placeholder={t('mods.collections.descriptionPlaceholder')} />
                )}
            </Field>
            <Facts
                data-testid="collection-counts"
                parts={[
                    onMods.length ? { em: t('mods.collections.countNow', { count: onMods.length }) } : t('mods.collections.countNow', { count: 0 }),
                    offCount ? t('mods.collections.offNote', { count: offCount }) : null,
                    localCount ? t('mods.collections.localNote', { count: localCount }) : null,
                ]}
            />
            <BlockButton
                size="md"
                variant="primary"
                tooltip={t('tips.mods.newCollection')}
                title={t(replacing ? 'mods.collections.replaceCollection' : 'mods.collections.saveCollection')}
                subtitle={t(replacing ? 'mods.collections.replaceCollectionSub' : 'mods.collections.saveCollectionSub')}
                onClick={() => void save({ name, description, author: author ?? account, version })}
                loading={isPending}
                disabled={name.trim().length === 0}
            />
        </Panel>
    );
}
