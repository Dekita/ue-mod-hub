import type { Core, GamesService } from '../core';
import type { IpcRouter } from '../ipc';
import { notImplemented } from '../base/stub';

export function createGamesService(_core: Core): GamesService {
    return notImplemented('games');
}

/** Handlers: games.* */
export function registerGamesHandlers(_ipc: IpcRouter, _core: Core): void {}
