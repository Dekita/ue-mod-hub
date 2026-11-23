import { AppError } from '@shared/errors';
import type { Core } from '../core';
import type { IpcRouter } from '../ipc';
import type { NexusServiceImpl } from './service';

const impls = new WeakMap<Core, NexusServiceImpl>();

/** Lets the handlers reach the commands that are not part of the shared NexusService interface. */
export function attachNexusImpl(core: Core, impl: NexusServiceImpl): void {
    impls.set(core, impl);
}

function implFor(core: Core): NexusServiceImpl {
    const impl = impls.get(core);
    if (!impl) throw new AppError('INTERNAL', 'Nexus service not initialised');
    return impl;
}

/** Nexus game domain of a managed game; UNSUPPORTED when the game has no Nexus page. */
export async function nexusSlugForGame(core: Pick<Core, 'games'>, gameId: string): Promise<string> {
    const game = (await core.games.list()).find((entry) => entry.id === gameId);
    if (!game) throw new AppError('GAME_NOT_FOUND', 'That game is not managed by the app.');
    if (!game.nexusSlug) throw new AppError('UNSUPPORTED', `${game.name} has no Nexus Mods page, so mods cannot be browsed for it.`);
    return game.nexusSlug;
}

/** Handlers: nexus.* and nxm.* */
export function registerNexusHandlers(ipc: IpcRouter, core: Core): void {
    ipc.handle('nexus.state', () => implFor(core).state());
    ipc.handle('nexus.setApiKey', ({ key }) => implFor(core).setApiKey(key));
    ipc.handle('nexus.clearApiKey', () => implFor(core).clearApiKey());
    ipc.handle('nexus.feed', async ({ gameId, feed }) => implFor(core).feed(await nexusSlugForGame(core, gameId), feed));
    ipc.handle('nexus.mod', async ({ gameId, modId, refresh }) => implFor(core).getMod(await nexusSlugForGame(core, gameId), modId, { refresh }));
    ipc.handle('nexus.files', async ({ gameId, modId, refresh }) =>
        implFor(core).getFiles(await nexusSlugForGame(core, gameId), modId, { refresh }),
    );
    ipc.handle('nexus.search', async ({ gameId, query, offset }) => implFor(core).search(await nexusSlugForGame(core, gameId), query, offset));

    ipc.handle('nxm.pending', () => implFor(core).pendingNxm());
    ipc.handle('nxm.dismiss', ({ token }) => implFor(core).dismissNxm(token));
}
