import { join } from 'node:path';
import { z } from 'zod';
import { AppError } from '@shared/errors';
import type { Logger, ModsService } from '../core';
import { readJsonFile, writeJsonFileAtomic } from './json-file';

const sessionSchema = z.object({
    gameId: z.string().min(1),
    modKeys: z.array(z.string()),
    /** Lower-cased process image names that count as "the game is running". */
    imageNames: z.array(z.string()),
    startedAt: z.string(),
});
const fileSchema = z.object({ version: z.literal(1), sessions: z.array(sessionSchema) });
type Session = z.infer<typeof sessionSchema>;

export interface VanillaDeps {
    stateDir: string;
    logger: Logger;
    mods: Pick<ModsService, 'disableAll' | 'enable'>;
    /** Running image names (lower-case), or null when unknown. */
    runningImages: () => Promise<Set<string> | null>;
    onRestored: (gameId: string) => void;
    pollMs?: number;
    /** How long to wait for the game process to appear before restoring ("it never started"). */
    startTimeoutMs?: number;
}

/**
 * Vanilla play: disables every enabled mod, persists what it disabled BEFORE the game starts, and
 * re-enables them when the game process exits. Sessions left over from a crash/quit are restored on
 * the next `resumePending()` (app start) or the next launch of that game.
 */
export class VanillaSessions {
    private readonly file: string;
    private readonly watchers = new Map<string, NodeJS.Timeout>();
    private queue: Promise<unknown> = Promise.resolve();
    private readonly pollMs: number;
    private readonly startTimeoutMs: number;

    constructor(private readonly deps: VanillaDeps) {
        this.file = join(deps.stateDir, 'vanilla-sessions.json');
        this.pollMs = deps.pollMs ?? 5_000;
        this.startTimeoutMs = deps.startTimeoutMs ?? 3 * 60_000;
    }

    private serial<T>(task: () => Promise<T>): Promise<T> {
        const run = this.queue.then(task, task);
        this.queue = run.catch(() => undefined);
        return run;
    }

    private async read(): Promise<Session[]> {
        const result = await readJsonFile(this.file, fileSchema);
        if (result.kind === 'invalid') this.deps.logger.error('vanilla session file is unreadable; disabled mods may need re-enabling by hand', result.error);
        return result.kind === 'ok' ? result.value.sessions : [];
    }

    private write(sessions: Session[]): Promise<void> {
        return writeJsonFileAtomic(this.file, { version: 1, sessions });
    }

    async pending(): Promise<Session[]> {
        return this.read();
    }

    isWatching(gameId: string): boolean {
        return this.watchers.has(gameId);
    }

    /** Disables mods, records them, runs `launch`, then watches for the game to exit. */
    async start(gameId: string, imageNames: string[], launch: () => Promise<void>): Promise<void> {
        if (this.watchers.has(gameId)) throw new AppError('BUSY', 'This game is already running in vanilla mode.');
        await this.restore(gameId);
        const session = await this.serial(async () => {
            const modKeys = await this.deps.mods.disableAll(gameId);
            const entry: Session = { gameId, modKeys, imageNames: imageNames.map((n) => n.toLowerCase()), startedAt: new Date().toISOString() };
            if (modKeys.length === 0) return null;
            try {
                await this.write([...(await this.read()).filter((s) => s.gameId !== gameId), entry]);
            } catch (error) {
                await this.deps.mods.enable(gameId, modKeys);
                throw error;
            }
            return entry;
        });
        try {
            await launch();
        } catch (error) {
            if (session) await this.restore(gameId);
            throw error;
        }
        if (session) this.watch(session);
    }

    /** Re-enables the mods of a pending session. Throws (and keeps the session) if that fails. */
    restore(gameId: string): Promise<void> {
        return this.serial(async () => {
            const sessions = await this.read();
            const session = sessions.find((s) => s.gameId === gameId);
            if (!session) return;
            this.stopWatching(gameId);
            try {
                await this.deps.mods.enable(gameId, session.modKeys);
            } catch (error) {
                if (!(error instanceof AppError && error.code === 'GAME_NOT_FOUND')) {
                    throw new AppError('IO', `Could not re-enable the mods disabled for vanilla play: ${AppError.from(error).message}`, { cause: error });
                }
                this.deps.logger.warn(`vanilla session for removed game ${gameId} dropped`);
            }
            await this.write(sessions.filter((s) => s.gameId !== gameId));
            this.deps.logger.info(`restored ${session.modKeys.length} mod(s) after vanilla play of ${gameId}`);
            this.deps.onRestored(gameId);
        });
    }

    /** App start: keep watching sessions whose game is still running, restore the rest. */
    async resumePending(): Promise<void> {
        const sessions = await this.serial(() => this.read());
        if (sessions.length === 0) return;
        const running = await this.deps.runningImages();
        for (const session of sessions) {
            if (this.watchers.has(session.gameId)) continue;
            if (running && session.imageNames.some((name) => running.has(name))) {
                this.watch(session, true);
                continue;
            }
            await this.restore(session.gameId).catch((error: unknown) => this.deps.logger.error(`vanilla restore failed for ${session.gameId}`, error));
        }
    }

    private stopWatching(gameId: string): void {
        const timer = this.watchers.get(gameId);
        if (timer) clearTimeout(timer);
        this.watchers.delete(gameId);
    }

    private watch(session: Session, alreadyRunning = false): void {
        const started = Date.now();
        let seen = alreadyRunning;
        let misses = 0;
        const tick = async (): Promise<void> => {
            if (!this.watchers.has(session.gameId)) return;
            const running = await this.deps.runningImages();
            if (!running) {
                this.stopWatching(session.gameId);
                this.deps.logger.warn(`cannot watch the game process; mods of ${session.gameId} are restored on next start or launch`);
                return;
            }
            const isRunning = session.imageNames.some((name) => running.has(name));
            if (isRunning) {
                seen = true;
                misses = 0;
            } else if (seen) {
                misses++;
            }
            const exited = seen && misses >= 2;
            const neverStarted = !seen && Date.now() - started > this.startTimeoutMs;
            if (exited || neverStarted) {
                if (neverStarted) this.deps.logger.warn(`${session.gameId} did not start within the timeout; restoring mods`);
                this.stopWatching(session.gameId);
                await this.restore(session.gameId).catch((error: unknown) =>
                    this.deps.logger.error(`vanilla restore failed for ${session.gameId}; retried on next start or launch`, error),
                );
                return;
            }
            schedule();
        };
        const schedule = (): void => {
            const timer = setTimeout(() => void tick(), this.pollMs);
            timer.unref?.();
            this.watchers.set(session.gameId, timer);
        };
        schedule();
    }

    dispose(): void {
        for (const gameId of [...this.watchers.keys()]) this.stopWatching(gameId);
    }
}
