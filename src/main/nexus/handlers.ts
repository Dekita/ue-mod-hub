/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/nexus/handlers.ts
* 
* Registers the Nexus IPC handlers and exposes commands that are not part of the shared service
* interface.
* 
*/
import { AppError } from '@shared/errors';
import type { Core } from '../core';
import type { IpcRouter } from '../ipc';
import type { NexusServiceImpl } from './service';

export async function nexusSlugForGame(core: Pick<Core, 'games'>, gameId: string): Promise<string> {
    const game = (await core.games.summaries()).find((entry) => entry.id === gameId);
    if (!game) throw new AppError('GAME_NOT_FOUND', 'That game is not managed by the app.');
    if (!game.nexusSlug) throw new AppError('UNSUPPORTED', `${game.name} has no Nexus Mods page, so mods cannot be browsed for it.`);
    return game.nexusSlug;
}

/** Handlers: nexus.* and nxm.* */
export function registerNexusHandlers(ipc: IpcRouter, nexus: NexusServiceImpl, core: Pick<Core, 'games'>): void {
    ipc.handle('nexus.state', () => nexus.state());
    ipc.handle('nexus.setApiKey', ({ key }) => nexus.setApiKey(key));
    ipc.handle('nexus.clearApiKey', () => nexus.clearApiKey());
    ipc.handle('nexus.tracked', async ({ gameId }) => nexus.tracked(await nexusSlugForGame(core, gameId)));
    ipc.handle('nexus.browse', async ({ gameId, query, sort, period, cursor }) => nexus.browse(await nexusSlugForGame(core, gameId), { query, sort, period, cursor }));
    ipc.handle('nexus.media', async ({ gameId, modId }) => nexus.media(await nexusSlugForGame(core, gameId), modId));
    ipc.handle('nexus.collections', async ({ gameId, query, sort, offset }) => nexus.browseCollections(await nexusSlugForGame(core, gameId), { search: query, sort, offset }));
    ipc.handle('nexus.collection', ({ gameSlug, slug, revision }) => nexus.collectionRevision(gameSlug, slug, revision));
    ipc.handle('nexus.mod', async ({ gameId, modId, refresh }) => nexus.getMod(await nexusSlugForGame(core, gameId), modId, { refresh }));
    ipc.handle('nexus.files', async ({ gameId, modId, refresh }) =>
        nexus.getFiles(await nexusSlugForGame(core, gameId), modId, { refresh }),
    );
    ipc.handle('nexus.fileContents', async ({ gameId, modId, fileId }) => nexus.fileContents(await nexusSlugForGame(core, gameId), modId, fileId));

    ipc.handle('nxm.pending', () => nexus.pendingNxm());
    ipc.handle('nxm.dismiss', ({ token }) => nexus.dismissNxm(token));
}
