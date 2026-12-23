/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/vanilla.ts
* 
* Records vanilla play sessions that disable mods and persists them so mods can be restored.
* 
*/
import { join } from 'node:path';
import { z } from 'zod';
import { AppError } from '@shared/errors';
import type { Logger, ModsService } from '../core';
import { readJsonFile, writeJsonFileAtomic } from '../base/json-file';

const sessionSchema = z.object({
    gameId: z.string().min(1),
    modKeys: z.array(z.string()),
    /** Lower-cased process image names that count as "the game is running". */
    imageNames: z.array(z.string()),
    startedAt: z.string(),
    /** Restores of this session that failed so far (absent in files written before this was counted). */
    attempts: z.number().int().min(0).optional(),
});
const fileSchema = z.object({ version: z.literal(1), sessions: z.array(sessionSchema) });
type Session = z.infer<typeof sessionSchema>;

/**
 * After this many failed restores of a session the app stops trying by itself on every start and tells
 * the user. The session is kept: the mods are tried again when the game is next launched.
 */
export const MAX_RESTORE_ATTEMPTS = 5;

/**
 * How long a game started from its exe may take to show up as a process before the launch counts as
 * failed and its mods are switched back on. The process is there within seconds; this allows for a slow disk.
 */
export const EXE_START_TIMEOUT_MS = 3 * 60_000;
/**
 * The same for a game started through the store client, which may update the game, sync its saves or
 * wait on a dialog of its own first, with no game process to see in the meantime. Switching the mods
 * back on during that wait would start the "vanilla" game with every mod on, so the wait is a long one.
 */
export const STORE_START_TIMEOUT_MS = 30 * 60_000;

export interface VanillaDeps {
    stateDir: string;
    logger: Logger;
    mods: Pick<ModsService, 'disableAll' | 'enable' | 'list'>;
    /** Running image names (lower-case), or null when unknown. */
    runningImages: () => Promise<Set<string> | null>;
    onRestored: (gameId: string) => void;
    /** Tells the user something no command is waiting to report (a restore after the game exited, or at app start). */
    notify: (text: string) => void;
    pollMs?: number;
    /** How long to wait for the game process to appear before restoring ("it never started"); default: by how the game is started. */
    startTimeoutMs?: number;
}

/**
 * Vanilla play: persists which mods are on, disables every one of them BEFORE the game starts, and
 * re-enables them when the game process exits. Sessions left over from a crash/quit are restored on
 * the next `resumePending()` (app start) or the next launch of that game.
 *
 * A session only ever holds mods that vanilla play switched off and that are still off for that
 * reason: one the user has switched on since (or removed) leaves it (`reconcile`), so a later retry
 * can not switch a mod back on that the user has turned off again on purpose.
 */
export class VanillaSessions {
    private readonly file: string;
    private readonly watchers = new Map<string, NodeJS.Timeout>();
    /**
     * Games whose vanilla launch is under way (mods being disabled, the game being started). Taken
     * before anything is awaited, so a second launch in that window can't restore the mods first.
     */
    private readonly starting = new Set<string>();
    private queue: Promise<unknown> = Promise.resolve();
    private readonly pollMs: number;
    private readonly startTimeoutMs: number | undefined;

    constructor(private readonly deps: VanillaDeps) {
        this.file = join(deps.stateDir, 'vanilla-sessions.json');
        this.pollMs = deps.pollMs ?? 5_000;
        this.startTimeoutMs = deps.startTimeoutMs;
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

    /** Each installed mod of the game by key (is it on, and its name), or null when that can not be read now. */
    private async modStates(gameId: string): Promise<Map<string, { enabled: boolean; name: string }> | null> {
        try {
            return new Map((await this.deps.mods.list(gameId)).map((mod) => [mod.key, { enabled: mod.enabled, name: mod.name }]));
        } catch {
            return null;
        }
    }

    /** Of a session's mods, the ones still installed and still off (all of them when that is not known). */
    private stillOff(session: Session, known: Map<string, { enabled: boolean }> | null): string[] {
        return known ? session.modKeys.filter((key) => known.get(key)?.enabled === false) : session.modKeys;
    }

    /**
     * Called whenever a game's mods changed. A mod of a pending session that is on again was switched on
     * by the user (a restore removes what it enables itself), and one that is gone was uninstalled: both
     * leave the session, so they are the user's from then on and no retry touches them.
     */
    reconcile(): Promise<void> {
        return this.serial(async () => {
            const sessions = await this.read();
            const next: Session[] = [];
            let changed = false;
            for (const session of sessions) {
                const modKeys = this.stillOff(session, await this.modStates(session.gameId));
                if (modKeys.length === session.modKeys.length) {
                    next.push(session);
                    continue;
                }
                changed = true;
                if (modKeys.length > 0) next.push({ ...session, modKeys });
                else this.stopWatching(session.gameId);
            }
            if (changed) await this.write(next);
        });
    }

    async pending(): Promise<Session[]> {
        return this.read();
    }

    /** True while a vanilla launch of the game is starting or its process is being watched. */
    isWatching(gameId: string): boolean {
        return this.starting.has(gameId) || this.watchers.has(gameId);
    }

    /**
     * Records the mods that are on, disables them, runs `launch`, then watches for the game to exit.
     * `viaStore`: the launch only asks the store client to start the game (see STORE_START_TIMEOUT_MS).
     */
    async start(gameId: string, imageNames: string[], launch: () => Promise<void>, options: { viaStore?: boolean } = {}): Promise<void> {
        if (this.isWatching(gameId)) throw new AppError('BUSY', 'This game is already running in vanilla mode.');
        this.starting.add(gameId);
        try {
            await this.startClaimed(gameId, imageNames, launch, this.startTimeoutMs ?? (options.viaStore ? STORE_START_TIMEOUT_MS : EXE_START_TIMEOUT_MS));
        } finally {
            this.starting.delete(gameId);
        }
    }

    private async startClaimed(gameId: string, imageNames: string[], launch: () => Promise<void>, startTimeoutMs: number): Promise<void> {
        // Mods a previous session could not bring back do not stop this launch: they stay in the session.
        await this.restore(gameId).catch((error: unknown) => this.deps.logger.warn(`mods of an earlier vanilla session of ${gameId} are still disabled`, error));
        let session: Session | null;
        try {
            session = await this.serial(async () => {
                const sessions = await this.read();
                const others = sessions.filter((s) => s.gameId !== gameId);
                // Mods an earlier session could not re-enable yet stay on the list.
                const waiting = sessions.find((s) => s.gameId === gameId)?.modKeys ?? [];
                const entry = (modKeys: string[]): Session => ({ gameId, modKeys, imageNames: imageNames.map((n) => n.toLowerCase()), startedAt: new Date().toISOString() });
                // Written down before a single mod is switched off: were the app to stop halfway through, the
                // session is what the mods are brought back from. A mod on this list that is in fact still on
                // does no harm: only mods that are off are ever switched on again (`stillOff`).
                const states = await this.modStates(gameId);
                const enabled = states ? [...states].filter(([, mod]) => mod.enabled).map(([key]) => key) : [];
                const planned = [...new Set([...waiting, ...enabled])];
                if (planned.length > 0) await this.write([...others, entry(planned)]);
                const disabled = await this.deps.mods.disableAll(gameId);
                const modKeys = [...new Set([...waiting, ...disabled])];
                if (modKeys.length === planned.length && modKeys.every((key) => planned.includes(key))) return modKeys.length > 0 ? entry(modKeys) : null;
                // What was switched off is not what was expected (the list could not be read, or a mod stayed on).
                try {
                    await this.write(modKeys.length > 0 ? [...others, entry(modKeys)] : others);
                } catch (error) {
                    // Nothing on file names these mods: they are switched back on, and the launch is called off.
                    if (!modKeys.every((key) => planned.includes(key))) {
                        await this.deps.mods.enable(gameId, disabled).catch(() => undefined);
                        throw error;
                    }
                    this.deps.logger.warn(`could not shorten the vanilla session of ${gameId}; it lists mods that stayed on`, error);
                }
                return modKeys.length > 0 ? entry(modKeys) : null;
            });
        } catch (error) {
            // Mods switched off before it failed are in the session: brought back now, not at the next start.
            await this.restore(gameId, true).catch((restoreError: unknown) => this.deps.logger.error(`vanilla restore failed for ${gameId}`, restoreError));
            throw error;
        }
        try {
            await launch();
        } catch (error) {
            if (!session) throw error;
            // The game did not start, which is what the user is told. Mods that could not be switched back
            // on as well are named after it, never instead of it.
            let restoreError: unknown = null;
            await this.restore(gameId).catch((failure: unknown) => {
                restoreError = failure;
            });
            if (restoreError === null) throw error;
            this.deps.logger.error(`could not re-enable the mods of ${gameId} after its launch failed`, restoreError);
            const launchError = AppError.from(error);
            throw new AppError(launchError.code, `${launchError.message} ${AppError.from(restoreError).message}`, { cause: error });
        }
        if (session) this.watch(session, false, startTimeoutMs);
    }

    /**
     * Re-enables the mods of a pending session that are still off, as many as can be. The session is
     * cleared when they are all back, or when the game itself is gone. Mods that could not be enabled
     * (a locked file, a drive that is not there, an archive that is missing) stay in the session, which
     * is never dropped while one of them is still off: they are tried again on the next app start or
     * launch. After MAX_RESTORE_ATTEMPTS failed tries the app gives up trying at every start (see
     * `resumePending`); launching the game still tries again.
     *
     * The user is told, with the mods named, the first time a restore fails and when the app gives up:
     * by the error thrown, or with `background` (nobody waits for the result) through `notify`. The
     * other failed tries only log, so a mod that cannot come back does not block every later launch.
     */
    restore(gameId: string, background = false): Promise<void> {
        return this.serial(async () => {
            const sessions = await this.read();
            const session = sessions.find((s) => s.gameId === gameId);
            if (!session) return;
            this.stopWatching(gameId);
            const known = await this.modStates(gameId);
            const wanted = this.stillOff(session, known);
            let failed: string[] = [];
            let cause: unknown = null;
            try {
                if (wanted.length > 0) ({ failed } = await this.deps.mods.enable(gameId, wanted));
            } catch (error) {
                if (error instanceof AppError && error.code === 'GAME_NOT_FOUND') {
                    this.deps.logger.warn(`vanilla session for removed game ${gameId} dropped`);
                } else {
                    failed = wanted;
                    cause = error;
                }
            }
            const others = sessions.filter((s) => s.gameId !== gameId);
            if (failed.length === 0) {
                await this.write(others);
                this.deps.onRestored(gameId);
                this.deps.logger.info(`restored ${wanted.length} mod(s) after vanilla play of ${gameId}`);
                return;
            }
            const attempts = (session.attempts ?? 0) + 1;
            await this.write([...others, { ...session, modKeys: failed, attempts }]);
            this.deps.onRestored(gameId);
            const gaveUp = attempts === MAX_RESTORE_ATTEMPTS;
            const next = attempts < MAX_RESTORE_ATTEMPTS ? 'trying again on the next start or launch' : 'trying again only when the game is launched';
            this.deps.logger.error(`could not re-enable ${failed.join(', ')} after vanilla play of ${gameId} (try ${attempts}); ${next}`, cause);
            if (attempts !== 1 && !gaveUp) return;
            const names = failed.map((key) => known?.get(key)?.name ?? key).join(', ');
            const message = gaveUp
                ? `These mods were disabled for vanilla play and could still not be enabled again after ${attempts} tries: ${names}. They stay disabled, and the app stops trying each time it starts. Enable them on the Mods page, or launch the game to try once more.`
                : `These mods were disabled for vanilla play and could not be enabled again: ${names}. Enable them on the Mods page.`;
            if (background) {
                this.deps.notify(message);
                return;
            }
            throw new AppError('IO', message, cause ? { cause } : undefined);
        });
    }

    /**
     * App start: keep watching sessions whose game is still running, restore the rest. A session the app
     * gave up on is left as it is (its mods stay named in it) until its game is launched.
     */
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
            if ((session.attempts ?? 0) >= MAX_RESTORE_ATTEMPTS) continue;
            await this.restore(session.gameId, true).catch((error: unknown) => this.deps.logger.error(`vanilla restore failed for ${session.gameId}`, error));
        }
    }

    private stopWatching(gameId: string): void {
        const timer = this.watchers.get(gameId);
        if (timer) clearTimeout(timer);
        this.watchers.delete(gameId);
    }

    private watch(session: Session, alreadyRunning = false, startTimeoutMs = EXE_START_TIMEOUT_MS): void {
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
            const neverStarted = !seen && Date.now() - started > startTimeoutMs;
            if (exited || neverStarted) {
                if (neverStarted) this.deps.logger.warn(`${session.gameId} did not start within the timeout; restoring mods`);
                this.stopWatching(session.gameId);
                await this.restore(session.gameId, true).catch((error: unknown) =>
                    this.deps.logger.error(`vanilla restore failed for ${session.gameId}`, error),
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
