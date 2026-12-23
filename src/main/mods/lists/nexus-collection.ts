/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/lists/nexus-collection.ts
*
* A collection published on Nexus Mods, read as the app's own kind of collection and planned like
* any other: its mods in the listed order, every one switched on, the optional ones marked so the
* preview can leave them out.
*
* What Nexus keeps in the collection's own bundle (installer choices, bundled files, the order mods
* load in) is not read, and neither are the things a revision lists that are hosted elsewhere: the
* plan names what is left out, so the preview can say so.
*
*/
import type { CollectionPlan, CollectionPlanNexus, NexusCollectionRevision } from '@shared/types';
import { AppError } from '@shared/errors';
import type { ModsContext } from '../context';
import { cleanInfo } from './collection';
import type { Collection } from './collection';
import { planCollection } from './lists';

export interface RevisionCollection {
    collection: Collection;
    /** The files (`<modId>:<fileId>`) the curator marked optional. */
    optional: Set<string>;
    nexus: CollectionPlanNexus;
}

/** A revision as a collection for the game `gameKey`. Pure. */
export function collectionFromRevision(revision: NexusCollectionRevision, gameKey: string): RevisionCollection {
    const about = revision.collection;
    const origin = { gameSlug: about.gameSlug, slug: about.slug, revision: revision.revision };
    return {
        collection: {
            gameKey,
            info: cleanInfo({ name: about.name, description: about.summary, author: about.author, version: `revision ${revision.revision}` }),
            loaders: [],
            mods: revision.mods.map((mod) => ({ modId: mod.modId, fileId: mod.fileId, ...(mod.name ? { name: mod.name } : {}), ...(mod.version ? { version: mod.version } : {}), enabled: true })),
            local: [],
            nexus: origin,
        },
        optional: new Set(revision.mods.filter((mod) => mod.optional).map((mod) => `${mod.modId}:${mod.fileId}`)),
        nexus: {
            ...origin,
            url: about.url,
            adult: about.adult,
            latestRevision: revision.latestRevision,
            external: revision.external,
            deletedFiles: revision.deletedFiles,
            otherGames: revision.otherGames,
        },
    };
}

/**
 * Plans a collection from Nexus Mods for the game: looks the revision up (`revision` null for the
 * newest published) and hands it to `planCollection`. Nothing changes on disk. Once applied it is
 * kept among the game's collections with where it came from.
 */
export async function planFromNexus(m: ModsContext, gameId: string, slug: string, revision: number | null): Promise<CollectionPlan> {
    const { game } = await m.resolveGame(gameId);
    if (!game.nexusSlug) throw new AppError('UNSUPPORTED', `${game.name} has no Nexus Mods page`);
    const found = await m.core.nexus.collectionRevision(game.nexusSlug, slug, revision);
    const { collection, optional, nexus } = collectionFromRevision(found, game.gameKey);
    return planCollection(m, gameId, collection, { label: found.collection.name, keep: true, optional, nexus });
}
