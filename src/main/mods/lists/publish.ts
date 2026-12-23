/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/lists/publish.ts
*
* Publishes a saved collection to Nexus Mods, as a draft the user finishes on the site.
*
* Two steps, so nothing is created before the user has said yes: `publishPreview` reads what would
* go in (it only looks things up), `publishCollection` is the job that builds the bundle, uploads
* it and creates the draft. The collection then remembers where it is on Nexus Mods, so publishing
* it again adds a revision to the same collection instead of creating a second one.
*
* What the site asks of a collection, checked here: a signed-in account, at least one mod from
* Nexus Mods, a name of 3 to 36 characters and a description. Mods without a Nexus page never go in,
* and neither does a mod that is switched off (the app keeps those for switching; what is published
* is the set that is played), nor one whose page Nexus Mods has removed or hidden since: the user
* is told what stays out.
*
*/
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { AppError } from '@shared/errors';
import type { CollectionPublishPreview, JobRef, NexusAccount, NexusMod } from '@shared/types';
import type { JobContext, ResolvedGame } from '../../core';
import { CollectionGone } from '../../nexus/publish';
import type { DraftResult } from '../../nexus/publish';
import type { ModsContext } from '../context';
import { loadManifest } from '../installer';
import { BUNDLE_ARCHIVE, NEXUS_COLLECTION_NAME, bundleIsAdult, collectionPayload, md5OfFile, vortexCollection, writeBundle } from './bundle';
import type { BundleInput, BundleMod } from './bundle';
import type { ListEntry } from './collection';
import { collectionPageUrl, shareableMods } from './saved';
import type { SavedCollections, StoredCollection } from './saved';

/** Mod pages asked about at once. */
const LOOKUPS_AT_ONCE = 4;
const CREATE_NEW = 'create';
const STOP = 'stop';

/** The collections being published right now, by game and name: one at a time each. */
export type PublishesRunning = Set<string>;
const runningKey = (gameId: string, name: string): string => `${gameId}|${name.trim().toLowerCase()}`;

interface Checked {
    stored: StoredCollection;
    game: ResolvedGame;
    domainName: string;
    account: NexusAccount;
    /** The mods that go in, each with its page on Nexus Mods. */
    mods: { entry: ListEntry & { fileId: number }; page: NexusMod }[];
    /** Names of the mods left out because their page is no longer on Nexus Mods (removed or hidden). */
    gone: string[];
    /** How many mods from Nexus Mods stay out because the collection has them switched off. */
    offCount: number;
    /** How many stay out because the file they were saved with is not known. */
    unknownCount: number;
}

/** Runs `task` over `items`, a few at a time, keeping their order. The first failure stops the rest. */
async function eachLimited<T, R>(items: readonly T[], task: (item: T, index: number) => Promise<R>): Promise<R[]> {
    const results = new Array<R>(items.length);
    let next = 0;
    let failed = false;
    const worker = async (): Promise<void> => {
        while (next < items.length && !failed) {
            const index = next++;
            try {
                results[index] = await task(items[index] as T, index);
            } catch (error) {
                failed = true;
                throw error;
            }
        }
    };
    await Promise.all(Array.from({ length: Math.min(LOOKUPS_AT_ONCE, items.length) }, worker));
    return results;
}

/**
 * Everything that must hold before a collection is published, and what it would hold. Only reads:
 * the saved collection, the installed mods, and each mod's page on Nexus Mods (the same request
 * the mod's details make). Throws with the reason when it cannot be published.
 */
async function check(m: ModsContext, saved: SavedCollections, gameId: string, name: string): Promise<Checked> {
    const stored = await saved.get(gameId, name);
    const { game, ctx } = await m.resolveGame(gameId);
    const domainName = game.nexusSlug;
    if (!domainName) throw new AppError('UNSUPPORTED', `${game.name} has no Nexus Mods page, so its collections cannot be published there.`);
    const state = m.core.nexus.state();
    if (!state.hasKey) throw new AppError('NEXUS_NO_KEY', 'Add your Nexus Mods API key in Settings first.');
    if (!state.account) throw new AppError('NEXUS_KEY_INVALID', 'Nexus Mods has not confirmed your API key. Check it in Settings, then try again.');
    const length = [...stored.name].length;
    if (length < NEXUS_COLLECTION_NAME.min || length > NEXUS_COLLECTION_NAME.max) {
        throw new AppError('INVALID_ARGS', `Nexus Mods wants a collection name of ${NEXUS_COLLECTION_NAME.min} to ${NEXUS_COLLECTION_NAME.max} characters. Save this collection under such a name, then publish that one.`);
    }
    if (!stored.description.trim()) throw new AppError('INVALID_ARGS', 'Give the collection a description before publishing it: save it again with one.');
    const shareable = shareableMods(stored, (await loadManifest(ctx)).mods).flatMap((entry) => (entry.fileId === null ? [] : [{ ...entry, fileId: entry.fileId }]));
    if (shareable.length === 0) throw new AppError('INVALID_ARGS', 'This collection has no mods from Nexus Mods to publish.');
    const entries = shareable.filter((entry) => entry.enabled !== false);
    if (entries.length === 0) throw new AppError('INVALID_ARGS', 'Every mod from Nexus Mods in this collection is switched off, so there is nothing to publish. Switch on the mods it should have, then update the collection.');
    // A mod Nexus Mods has removed or hidden cannot be in a published collection. It is left out, as a
    // local mod is, and named to the user: the rest of the collection is still worth publishing.
    type Looked = { found: Checked['mods'][number] } | { gone: string };
    const looked = await eachLimited(entries, async (entry): Promise<Looked> => {
        try {
            const page = await m.core.nexus.getMod(domainName, entry.modId);
            return page.available ? { found: { entry, page } } : { gone: page.name || entry.name || `Mod ${entry.modId}` };
        } catch (error) {
            const appError = AppError.from(error);
            if (appError.code !== 'NOT_FOUND') throw appError;
            return { gone: entry.name ?? `Mod ${entry.modId}` };
        }
    });
    const mods = looked.flatMap((one) => ('found' in one ? [one.found] : []));
    const gone = looked.flatMap((one) => ('gone' in one ? [one.gone] : []));
    if (mods.length === 0) throw new AppError('INVALID_ARGS', 'Every mod in this collection has been removed from Nexus Mods, so there is nothing to publish.');
    return { stored, game, domainName, account: state.account, mods, gone, offCount: shareable.length - entries.length, unknownCount: Math.max(0, stored.mods.length - shareable.length) };
}

const publishedOf = (stored: StoredCollection): CollectionPublishPreview['published'] =>
    stored.published ? { revision: stored.published.revision, url: collectionPageUrl(stored.published.gameSlug, stored.published.slug) } : null;

/** What publishing the collection would send, for the user to confirm. Nothing is created or uploaded. */
export async function publishPreview(m: ModsContext, saved: SavedCollections, gameId: string, name: string): Promise<CollectionPublishPreview> {
    const checked = await check(m, saved, gameId, name);
    return {
        name: checked.stored.name,
        account: checked.account.name,
        modCount: checked.mods.length,
        offCount: checked.offCount,
        localCount: checked.stored.local.length,
        unknownCount: checked.unknownCount,
        gone: checked.gone,
        adult: checked.mods.some((mod) => mod.page.adult),
        published: publishedOf(checked.stored),
    };
}

/**
 * What is known about each mod's file: the MD5 and size of the archive the app downloaded (when it
 * still has it), and what Nexus calls the file. A lookup that fails leaves that detail out.
 */
async function bundleMods(m: ModsContext, checked: Checked, job: JobContext): Promise<BundleMod[]> {
    const total = checked.mods.length;
    const result: BundleMod[] = [];
    for (const [index, { entry, page }] of checked.mods.entries()) {
        job.throwIfCancelled();
        job.progress(0.05 + 0.3 * (index / total), `Reading mod details (${index + 1} of ${total})`);
        const file = await m.core.nexus
            .getFiles(checked.domainName, entry.modId)
            .then((files) => files.find((f) => f.fileId === entry.fileId) ?? null)
            .catch(() => null);
        const cached = await m.cache.findNexus(checked.domainName, entry.modId, entry.fileId).catch(() => null);
        const hashed = cached
            ? await md5OfFile(cached.absPath, job.signal).catch((error: unknown) => {
                  if (job.signal.aborted) throw error;
                  return null;
              })
            : null;
        const sizeBytes = hashed?.sizeBytes ?? (file && file.sizeBytes > 0 ? file.sizeBytes : undefined);
        result.push({
            modId: entry.modId,
            fileId: entry.fileId,
            name: entry.name || page.name,
            version: entry.version || file?.version || page.version || '',
            enabled: entry.enabled !== false,
            ...(page.author ? { author: page.author } : {}),
            adult: page.adult,
            ...(hashed ? { md5: hashed.md5 } : {}),
            ...(sizeBytes ? { sizeBytes } : {}),
            ...(file?.name ? { logicalFilename: file.name } : {}),
        });
    }
    return result;
}

function megabytes(bytes: number): string {
    return bytes >= 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * The job: builds the bundle, uploads it and creates the draft (a new collection, or a new revision
 * of the one it was published as before). Refuses while the same collection is being published.
 * Stopping it works until the draft is being created; that one request is seen through.
 */
export function publishCollection(m: ModsContext, saved: SavedCollections, running: PublishesRunning, gameId: string, name: string): JobRef {
    const key = runningKey(gameId, name);
    if (running.has(key)) throw new AppError('BUSY', 'This collection is already being published.');
    return m.startJob({ kind: 'publish', subject: { kind: 'collection', gameId, name }, title: `Publish collection: ${name}`, gameId }, async (job) => {
        let dir: string | null = null;
        // Set as the task starts (before its first wait), so a job that never runs leaves nothing behind.
        running.add(key);
        try {
            job.progress(0.02, 'Checking the collection');
            const checked = await check(m, saved, gameId, name);
            const { stored, account, domainName } = checked;
            if (checked.gone.length > 0) job.log(`Left out, no longer on Nexus Mods: ${checked.gone.join(', ')}`, 'warn');
            const mods = await bundleMods(m, checked, job);
            const input: BundleInput = {
                gameKey: checked.game.gameKey,
                domainName,
                info: { name: stored.name, description: stored.description, author: stored.author || account.name, authorUrl: `https://www.nexusmods.com/users/${account.userId}`, version: stored.version },
                loaders: stored.loaders,
                mods,
            };

            job.throwIfCancelled();
            job.progress(0.38, 'Building the collection file');
            dir = await mkdtemp(join(m.core.paths.tempDir, 'publish-'));
            const archive = await writeBundle(dir, vortexCollection(input));
            job.log(`Built the collection file: ${mods.length} mod(s)${bundleIsAdult(mods) ? ', marked adult' : ''}`);

            job.throwIfCancelled();
            job.progress(0.4, 'Uploading to Nexus Mods');
            const uploadId = await m.core.nexus.uploadCollectionBundle(archive, BUNDLE_ARCHIVE, {
                signal: job.signal,
                onStep(step) {
                    if (step.step === 'upload') job.progress(0.4 + 0.35 * (step.totalBytes > 0 ? step.sentBytes / step.totalBytes : 1), `Uploading to Nexus Mods (${megabytes(step.sentBytes)} of ${megabytes(step.totalBytes)})`);
                    else job.progress(0.78, 'Waiting for Nexus Mods to check the upload');
                },
            });
            job.log('Uploaded the collection file');

            const payload = collectionPayload(input);
            let previous = stored.published ?? null;
            let draft: DraftResult;
            for (;;) {
                job.throwIfCancelled();
                job.progress(0.85, previous ? 'Creating the new revision on Nexus Mods' : 'Creating the draft on Nexus Mods');
                try {
                    draft = await m.core.nexus.createCollectionDraft({ uploadId, collectionId: previous?.collectionId ?? null, payload });
                    break;
                } catch (error) {
                    if (!(error instanceof CollectionGone) || !previous) throw error;
                    // Nothing was created. The upload is still unused, so a new collection can be made from it.
                    const choice = await job.ask({
                        title: 'This Collection Is No Longer On Nexus Mods',
                        body: `"${stored.name}" was published as a collection that Nexus Mods cannot find now for ${account.name}. It may have been deleted there, or belong to another account. Create a new collection instead?`,
                        details: [collectionPageUrl(previous.gameSlug, previous.slug)],
                        choices: [
                            { id: STOP, label: 'Stop', detail: 'Nothing is created.' },
                            { id: CREATE_NEW, label: 'Create A New Collection', detail: 'A new draft, with a new link.' },
                        ],
                        defaultChoice: STOP,
                    });
                    if (choice !== CREATE_NEW) throw new AppError('CANCELLED', 'Publishing cancelled');
                    previous = null;
                }
            }

            // The draft exists from here on: whatever goes wrong below, the collection remembers it.
            const slug = draft.slug ?? previous?.slug ?? null;
            if (!slug) throw new AppError('NEXUS_ERROR', 'Nexus Mods created the draft but did not say where. Look at My Collections on nexusmods.com.');
            await saved.setPublished(gameId, stored.name, { collectionId: draft.collectionId, slug, gameSlug: domainName, revision: draft.revisionNumber, publishedAt: new Date().toISOString() });
            const url = collectionPageUrl(domainName, slug);
            job.notice(`Revision ${draft.revisionNumber} of "${stored.name}" is on Nexus Mods as a draft. Finish and publish it on the site: ${url}`);
            return { url, revision: draft.revisionNumber };
        } finally {
            running.delete(key);
            if (dir) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
        }
    });
}
