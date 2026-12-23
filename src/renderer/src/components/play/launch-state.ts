/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/play/launch-state.ts
* 
* Pure logic that decides whether the Play screen launch buttons are enabled and why not.
* 
*/
import type { ErrorCode } from '@shared/errors';
import { isJobActive } from '@/data/jobs';
import type { Job, ManagedGame } from '@shared/types';
import { isApiError } from '@/lib/api';

/** Why the launch buttons are disabled, or null when they can be used. */
export type LaunchBlock = 'invalid' | 'launching' | 'busy' | null;

export interface LaunchState {
    disabled: boolean;
    reason: LaunchBlock;
    /** Show "Play without mods" at all (pointless when no mod is enabled). */
    showVanilla: boolean;
}

/** Job kinds that change files in the game folder; launching meanwhile could load half-installed mods. */
const FILE_CHANGING_KINDS = new Set<Job['kind']>(['install', 'modloader', 'modlist', 'repair']);

/** Running jobs that should block launching this game. */
export function blockingJobs(jobs: readonly Job[], gameId: string): Job[] {
    return jobs.filter((job) => job.gameId === gameId && isJobActive(job) && FILE_CHANGING_KINDS.has(job.kind));
}

export interface LaunchStateInput {
    game: Pick<ManagedGame, 'id' | 'valid' | 'enabledModCount'>;
    jobs: readonly Job[];
    /** A launch command is in flight. */
    pending: boolean;
    /** A launch just succeeded; the game is starting (prevents double launches). */
    starting: boolean;
}

export function launchState({ game, jobs, pending, starting }: LaunchStateInput): LaunchState {
    const showVanilla = game.enabledModCount > 0;
    if (!game.valid) return { disabled: true, reason: 'invalid', showVanilla };
    if (pending || starting) return { disabled: true, reason: 'launching', showVanilla };
    if (blockingJobs(jobs, game.id).length > 0) return { disabled: true, reason: 'busy', showVanilla };
    return { disabled: false, reason: null, showVanilla };
}

export type LaunchErrorKind = 'invalid' | 'busy' | 'other';

const INVALID_CODES = new Set<ErrorCode>(['GAME_INVALID', 'GAME_NOT_FOUND']);

/** Classifies a games.launch failure for a friendly message. */
export function launchErrorKind(error: unknown): LaunchErrorKind {
    if (!isApiError(error)) return 'other';
    if (INVALID_CODES.has(error.code)) return 'invalid';
    if (error.code === 'BUSY') return 'busy';
    return 'other';
}
