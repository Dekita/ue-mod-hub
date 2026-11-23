import { join } from 'node:path';
import { AppError } from '@shared/errors';
import type { LogSnapshot, LogSource } from '@shared/types';
import type { Core } from '../core';
import type { IpcRouter } from '../ipc';
import { readTail } from './tail';
import { LogWatchers, pollingWatcher } from './watchers';

interface LogTarget {
    source: LogSource;
    gameId: string | null;
    path: string;
}

/** App log, or `<ue4ssRoot>/UE4SS.log` of the given (else the active) game. */
export async function resolveLogTarget(core: Core, source: LogSource, gameId?: string): Promise<LogTarget> {
    if (source === 'app') return { source, gameId: null, path: core.paths.logFile };
    const id = gameId ?? core.settings.get().activeGameId;
    if (!id) throw new AppError('INVALID_ARGS', 'No game selected');
    const game = await core.games.resolve(id);
    return { source, gameId: id, path: join(game.paths.ue4ssRoot, 'UE4SS.log') };
}

export async function readLog(core: Core, source: LogSource, gameId?: string): Promise<LogSnapshot> {
    const target = await resolveLogTarget(core, source, gameId);
    const tail = await readTail(target.path);
    return { source, exists: tail.exists, path: target.path, text: tail.text, truncated: tail.truncated };
}

const watchKey = (target: LogTarget): string => `${target.source}:${target.gameId ?? ''}`;

/** Handlers: logs.* */
export function registerLogsHandlers(ipc: IpcRouter, core: Core): void {
    const watchers = new LogWatchers(pollingWatcher);
    const trackedSenders = new Set<number>();

    ipc.handle('logs.read', ({ source, gameId }) => readLog(core, source, gameId));

    ipc.handle('logs.watch', async ({ source, gameId }, ctx) => {
        const target = await resolveLogTarget(core, source, gameId);
        const senderId = ctx.sender.id;
        if (!trackedSenders.has(senderId)) {
            trackedSenders.add(senderId);
            ctx.sender.once('destroyed', () => {
                trackedSenders.delete(senderId);
                watchers.releaseSender(senderId);
            });
        }
        watchers.watch(watchKey(target), target.path, senderId, () => core.events.emit('logs.changed', { source: target.source, gameId: target.gameId }));
    });

    ipc.handle('logs.unwatch', ({ source, gameId }, ctx) => {
        // Built without resolving the game, so unwatching a game that has since become invalid still works.
        const id = source === 'app' ? null : (gameId ?? core.settings.get().activeGameId);
        watchers.unwatch(`${source}:${id ?? ''}`, ctx.sender.id);
    });
}
