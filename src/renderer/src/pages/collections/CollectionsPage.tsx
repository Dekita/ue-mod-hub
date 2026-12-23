/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/collections/CollectionsPage.tsx
*
* The Collections page for the active game, with the same shell and segmented strip as the Mods
* page: Your Collections (the saved list, saving the mods as they are, loading one from a file) and
* Browse Nexus Mods (the collections shared for the game there, searched and sorted).
*
*/
import { useParams, useSearchParams } from 'react-router-dom';
import type { ManagedGame } from '@shared/types';
import { BlockButton, BlockLink, EmptyState, Panel, SearchInput, SegNav, Skeleton } from '@/components/ui';
import { Page } from '@/components/shell/Page';
import { useActiveGame } from '@/data';
import { useI18n } from '@/i18n';
import { useSearchField } from '@/pages/mods/useSearchField';
import { BrowseCollections } from './BrowseCollections';
import { COLLECTION_TAB_PATHS, collectionSort, resolveCollectionsTab, withCollectionSort } from './collections-route';
import type { CollectionsTab } from './collections-route';
import { YourCollections } from './YourCollections';

/**
 * Collections for the active game. Routes:
 *   /collections          → Your Collections
 *   /collections/browse   → the game's collections on Nexus Mods
 *   ?q=<text>             → search words for the browse tab
 *   ?sort=<sort>          → its order (absent: most endorsed)
 */
export function CollectionsPage() {
    const { t } = useI18n();
    const params = useParams();
    const { game, isLoading } = useActiveGame();

    if (!game && isLoading) {
        return (
            <Page>
                <Skeleton className="h-64 rounded-[10px]" />
            </Page>
        );
    }
    if (!game) {
        return (
            <Page>
                <Panel>
                    <EmptyState
                        title={t('pages.noGame')}
                        description={t('pages.noGameHint')}
                        action={<BlockLink to="/settings/games" variant="primary" size="md" tooltip={t('tips.mods.addGame')} title={t('pages.addGame')} subtitle={t('mods.page.addGameSub')} />}
                    />
                </Panel>
            </Page>
        );
    }
    if (!game.valid) {
        return (
            <Page>
                <Panel>
                    <EmptyState
                        title={t('mods.invalidGame.title', { game: game.name })}
                        description={t('mods.invalidGame.body')}
                        action={<BlockLink to="/settings/games" variant="primary" size="md" tooltip={t('tips.mods.fixGame')} title={t('mods.invalidGame.action')} subtitle={t('mods.invalidGame.actionSub')} />}
                    />
                </Panel>
            </Page>
        );
    }
    return <CollectionsArea key={game.id} game={game} tab={resolveCollectionsTab(params['*'] ?? '')} />;
}

function CollectionsArea({ game, tab }: { game: ManagedGame; tab: CollectionsTab }) {
    const { t } = useI18n();
    const [params, setParams] = useSearchParams();
    // The search field writes ?q= (debounced, or at once on Find) so Back restores it.
    const [input, setInput, query] = useSearchField('q', 350);
    const sort = collectionSort(params);
    const find = () => {
        const text = input.trim();
        if (!text) return;
        setParams((prev) => {
            const next = new URLSearchParams(prev);
            next.set('q', text);
            return next;
        });
    };

    return (
        <div className="relative min-h-full">
            <Page>
                {/* Route links, not tabs, as on the Mods page. */}
                <SegNav<CollectionsTab>
                    aria-label={t('collections.viewsLabel')}
                    value={tab}
                    onNavigate={() => setInput('')}
                    items={[
                        { value: 'yours', label: t('collections.tabs.yours'), to: COLLECTION_TAB_PATHS.yours },
                        { value: 'browse', label: t('collections.tabs.browse'), to: COLLECTION_TAB_PATHS.browse },
                    ]}
                />

                {tab === 'yours' ? (
                    <YourCollections game={game} />
                ) : !game.nexusSlug ? (
                    <Panel>
                        <EmptyState
                            title={t('collections.browse.noNexus', { game: game.name })}
                            description={t('collections.browse.noNexusHint')}
                            action={<BlockLink to={COLLECTION_TAB_PATHS.yours} variant="primary" size="md" title={t('collections.browse.yours')} subtitle={t('collections.browse.yoursSub')} />}
                        />
                    </Panel>
                ) : (
                    <>
                        <div className="flex items-center gap-3">
                            <SearchInput
                                value={input}
                                onValueChange={(v) => setInput(v.slice(0, 100))}
                                placeholder={t('collections.browse.searchPlaceholder')}
                                aria-label={t('collections.browse.searchLabel')}
                                clearLabel={t('common.clear')}
                                containerClassName="flex-1"
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') find();
                                }}
                            />
                            <BlockButton variant="primary" size="sm" className="w-24 shrink-0" tooltip={t('tips.mods.findCollections')} title={t('mods.page.find')} disabled={!input.trim()} onClick={find} />
                        </div>
                        <BrowseCollections key={query} game={game} query={query} sort={sort} onSortChange={(value) => setParams((prev) => withCollectionSort(prev, value), { replace: true })} />
                        <p className="text-center text-sm text-muted">
                            {t('mods.page.powered')} <span className="font-bold text-acc-text">{t('app.nexus')}</span>
                        </p>
                    </>
                )}
            </Page>
        </div>
    );
}
