/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/mods/CollectionsDialog.tsx
*
* The quick way to a game's collections from the Installed tab: save the mods as they are now under
* a name, switch to a saved collection, or delete one. It lists the same collections as the
* Collections page, where they are described, shared and loaded from a file.
*
*/
import { useState } from 'react';
import type { ManagedGame } from '@shared/types';
import { BlockButton, BlockLink, Dialog, Input } from '@/components/ui';
import { CollectionList, useSaveCollection } from '@/components/mods/CollectionList';
import { useCommandQuery } from '@/data';
import { useI18n } from '@/i18n';

export function CollectionsDialog({ game, open, onOpenChange }: { game: ManagedGame; open: boolean; onOpenChange: (open: boolean) => void }) {
    const { t } = useI18n();
    const mods = useCommandQuery('mods.list', { gameId: game.id }).data ?? [];
    const [name, setName] = useState('');
    const { save, replaces, isPending } = useSaveCollection(game, () => setName(''));
    const clean = name.trim();
    const onSave = () => void save({ name: clean });

    return (
        <Dialog
            open={open}
            onOpenChange={onOpenChange}
            size="md"
            title={t('mods.collections.title', { game: game.name })}
            description={t('mods.collections.body')}
            footer={<BlockLink size="sm" to="/collections" tooltip={t('tips.mods.manageCollections')} title={t('mods.collections.manage')} onClick={() => onOpenChange(false)} />}
        >
            <div className="flex flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                    <label htmlFor="collection-name" className="font-bold text-heading">
                        {t('mods.collections.saveLabel', { count: mods.length })}
                    </label>
                    <div className="flex items-center gap-2">
                        <Input
                            id="collection-name"
                            size="sm"
                            maxLength={60}
                            containerClassName="min-w-0 flex-1"
                            placeholder={t('mods.collections.namePlaceholder')}
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            onKeyDown={(e) => (e.key === 'Enter' ? onSave() : undefined)}
                        />
                        <BlockButton size="xs" variant="primary" tooltip={t('tips.mods.saveCollection')} title={t(replaces(clean) ? 'mods.collections.replace' : 'mods.collections.save')} disabled={!clean} loading={isPending} onClick={onSave} />
                    </div>
                </div>
                <CollectionList game={game} onSwitched={() => onOpenChange(false)} />
            </div>
        </Dialog>
    );
}
