/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/logs/index.ts
* 
* Resolves which log file to read, the app log or a game's UE4SS or DNA log, and serves it.
* 
*/
import { join } from 'node:path';
import { AppError } from '@shared/errors';
import type { LogSnapshot, LogSource } from '@shared/types';
import type { Core } from '../core';
import type { IpcRouter } from '../ipc';
import { readTail } from './tail';
import { LogSubscriptions, LogWatchers, pollingWatcher } from './watchers';

interface LogTarget {
    source: LogSource;
    gameId: string | null;
    path: string;
}

/** App log, or the given (else the active) game's `<ue4ssRoot>/UE4SS.log` or `<dnaRoot>/Saved/DNA.log`. */
export async function resolveLogTarget(core: Pick<Core, 'games' | 'paths' | 'settings'>, source: LogSource, gameId?: string): Promise<LogTarget> {
    if (source === 'app') return { source, gameId: null, path: core.paths.logFile };
    const id = gameId ?? core.settings.get().activeGameId;
    if (!id) throw new AppError('INVALID_ARGS', 'No game selected');
    const game = await core.games.resolve(id);
    const path = source === 'dna' ? join(game.paths.dnaRoot, 'Saved', 'DNA.log') : join(game.paths.ue4ssRoot, 'UE4SS.log');
    return { source, gameId: id, path };
}

export async function readLog(core: Pick<Core, 'games' | 'paths' | 'settings'>, source: LogSource, gameId?: string): Promise<LogSnapshot> {
    const target = await resolveLogTarget(core, source, gameId);
    const tail = await readTail(target.path);
    return { source, exists: tail.exists, path: target.path, text: tail.text, truncated: tail.truncated };
}

const watchKey = (target: LogTarget): string => `${target.source}:${target.gameId ?? ''}`;

/** Handlers: logs.* */
export function registerLogsHandlers(ipc: IpcRouter, core: Pick<Core, 'events' | 'games' | 'paths' | 'settings'>): void {
    const subscriptions = new LogSubscriptions(new LogWatchers(pollingWatcher));
    const trackedSenders = new Set<number>();

    ipc.handle('logs.read', ({ source, gameId }) => readLog(core, source, gameId));

    ipc.handle('logs.watch', async ({ source, gameId }, ctx) => {
        const target = await resolveLogTarget(core, source, gameId);
        const senderId = ctx.sender.id;
        if (!trackedSenders.has(senderId)) {
            trackedSenders.add(senderId);
            ctx.sender.once('destroyed', () => {
                trackedSenders.delete(senderId);
                subscriptions.releaseSender(senderId);
            });
        }
        subscriptions.watch(senderId, source, gameId, watchKey(target), target.path, () => core.events.emit('logs.changed', { source: target.source, gameId: target.gameId }));
    });

    ipc.handle('logs.unwatch', ({ source, gameId }, ctx) => subscriptions.unwatch(ctx.sender.id, source, gameId));
}
