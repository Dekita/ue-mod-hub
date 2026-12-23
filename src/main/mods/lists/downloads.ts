/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/lists/downloads.ts
*
* A collection for an account without Nexus Mods Premium: the app may not download its mods on its
* own, so the user presses "Mod Manager Download" on each mod's page. While a collection's preview
* is open it watches for those links. One that is for a file the preview waits for is downloaded to
* the cache at once, without asking again (the user asked for it there), and the plan's item for it
* is no longer blocked. Applying the plan then installs it like any other.
*
* Nothing is installed here, and no page is ever opened from here: the user opens each one.
*
*/
import { AppError } from '@shared/errors';
import type { NxmRequest, PlanDownloads } from '@shared/types';
import type { ModsContext } from '../context';
import { canApply } from './modlist';
import type { StoredPlan } from './modlist';

const fileKey = (modId: number, fileId: number): string => `${modId}:${fileId}`;

function snapshot(stored: StoredPlan): PlanDownloads {
    const files = [...(stored.watch?.files ?? [])].map(([key, state]) => {
        const [modId, fileId] = key.split(':').map(Number) as [number, number];
        return { modId, fileId, state };
    });
    return { planId: stored.plan.planId, files };
}

const announce = (m: ModsContext, stored: StoredPlan): void => m.core.events.emit('mods.planDownloads', snapshot(stored));

/**
 * Starts waiting for the plan's files that the user downloads from the mod pages, and says where
 * each stands. Asking again changes nothing. Throws NOT_FOUND when the plan has expired.
 */
export function watchPlan(m: ModsContext, planId: string): PlanDownloads {
    const stored = m.plans.get(planId);
    if (!stored.watch) {
        const waiting = stored.plan.items.flatMap((item) => (item.manual && item.blocked !== null && item.nexus ? [[fileKey(item.nexus.modId, item.nexus.fileId), 'waiting'] as const] : []));
        stored.watch = { files: new Map(waiting), releases: [] };
    }
    m.plans.touch(planId);
    return snapshot(stored);
}

/** The preview was closed without applying: links are asked about as usual again. What was downloaded stays in the cache. */
export function unwatchPlan(m: ModsContext, planId: string): void {
    m.plans.unwatch(planId);
}

/**
 * Takes a mod file's link when a watched plan waits for that file of that Nexus game, and downloads
 * it as a job. The plan's own game counts, not the one the link was routed to: a game and its
 * dedicated server share a Nexus page. False for any other link (a loader's, a game config's, a
 * collection's, a file nobody waits for).
 */
export function claimNxmLink(m: ModsContext, request: NxmRequest): boolean {
    if (request.collection || request.modloaderKind || request.gameConfig) return false;
    const key = fileKey(request.modId, request.fileId);
    const stored = m.plans.watched().find((s) => s.gameSlug === request.gameSlug && s.watch?.files.has(key) && s.watch.files.get(key) !== 'ready');
    const watch = stored?.watch;
    if (!stored || !watch) return false;
    // A second click on the site while the first download runs: nothing more to do.
    if (watch.files.get(key) === 'downloading') return true;
    const item = stored.plan.items.find((i) => i.nexus?.modId === request.modId && i.nexus.fileId === request.fileId);
    const nexus = m.core.nexus;
    const set = (state: 'waiting' | 'downloading' | 'ready'): void => {
        // The plan may have been applied or closed meanwhile: then nobody is told.
        if (stored.watch !== watch) return;
        watch.files.set(key, state);
        announce(m, stored);
    };
    set('downloading');
    m.plans.touch(stored.plan.planId);
    const title = `Download ${item?.name ?? `mod ${request.modId}`}`;
    const gameId = stored.plan.gameId;
    m.startJob({ kind: 'download', subject: { kind: 'nexusFile', gameId, modId: request.modId, fileId: request.fileId }, title, gameId }, async (job) => {
        nexus.nxmStarted(request.token);
        try {
            const grant = nexus.nxmGrant(request.token);
            if (!grant) throw new AppError('NOT_FOUND', 'This download link has expired. Use "Mod manager download" on Nexus Mods again.');
            const { game } = await m.resolveGame(gameId);
            const file = (await nexus.getFiles(grant.gameSlug, grant.modId)).find((f) => f.fileId === grant.fileId);
            if (!file) throw new AppError('MOD_NOT_FOUND', 'This file is no longer available on Nexus Mods');
            job.log(`Getting ${file.fileName}`);
            const archive = await m.cache.ensureNexus({
                gameKey: game.gameKey,
                nexusSlug: grant.gameSlug,
                modId: grant.modId,
                fileId: grant.fileId,
                fileName: file.fileName,
                nxm: { key: grant.key, expires: grant.expires },
                signal: job.signal,
                onProgress: ({ receivedBytes, totalBytes }) => job.progress(totalBytes ? receivedBytes / totalBytes : null, 'Downloading'),
            });
            nexus.nxmUsed(request.token);
            if (stored.watch === watch) {
                // Held in the cache until the collection is applied or its preview is closed.
                watch.releases.push(archive.release);
                if (item) {
                    item.blocked = null;
                    delete item.manual;
                    if (!item.version && file.version) item.version = file.version;
                }
                stored.plan.canApply = canApply(stored.plan.items);
            } else archive.release();
            job.log('Downloaded. It installs when the collection is applied.');
            set('ready');
        } catch (error) {
            // The link is used up either way: the preview offers the mod's page again.
            nexus.dismissNxm(request.token);
            set('waiting');
            throw error;
        }
    });
    return true;
}
