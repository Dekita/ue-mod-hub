/** Pure join-flow logic for the server details dialog. */
import type { ManagedGame, ServerEntry } from '@shared/types';
import { isApiError } from '@/lib/api';

export type JoinErrorKind = 'password' | 'notFullGame' | 'invalidGame' | 'gone' | 'busy' | 'other';

/** Classifies a servers.join failure (codes from main's servers service). */
export function joinErrorKind(error: unknown): JoinErrorKind {
    if (!isApiError(error)) return 'other';
    switch (error.code) {
        case 'INVALID_ARGS':
            return 'password';
        case 'UNSUPPORTED':
            return 'notFullGame';
        case 'GAME_INVALID':
        case 'GAME_NOT_FOUND':
            return 'invalidGame';
        case 'NOT_FOUND':
            return 'gone';
        case 'BUSY':
            return 'busy';
        default:
            return 'other';
    }
}

export type JoinBlock = 'notFullGame' | 'invalidGame' | 'needsPassword' | null;

/** Why Join can't be pressed yet, or null. */
export function joinBlock(game: Pick<ManagedGame, 'gameKey' | 'variant' | 'valid'>, server: Pick<ServerEntry, 'hasPassword' | 'hasSavedPassword'>, password: string): JoinBlock {
    if (game.gameKey !== 'palworld' || game.variant !== 'game') return 'notFullGame';
    if (!game.valid) return 'invalidGame';
    if (server.hasPassword && !server.hasSavedPassword && password.length === 0) return 'needsPassword';
    return null;
}

/**
 * Arguments for servers.join. `remember` is only sent with a typed password: main treats
 * `remember: false` as "forget the saved one", which must never happen by accident.
 */
export function joinArgs(gameId: string, serverId: string, password: string, remember: boolean) {
    if (!password) return { gameId, serverId };
    return { gameId, serverId, password, remember };
}
