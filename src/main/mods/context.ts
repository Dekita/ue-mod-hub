/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/context.ts
* 
* Builds the shared mods service context: game contexts, per-game locking, jobs and change
* notification.
* 
* Shared plumbing of the mods service: game contexts, locking, jobs and change notification.
* 
*/
import { dirname, resolve } from 'node:path';
import type { JobQuestion, JobRef } from '@shared/types';
import type { Core, JobContext, JobSpec, Logger, ResolvedGame } from '../core';
import { ArchiveCache } from './store/cache';
import { installStaged, stageArchive } from './installer';
import { recoverJournal, sweepStashes } from './journal';
import type { ModMetadata, StagedArchive, StepProgress } from './installer';
import type { ModRecord } from './store/manifest';
import { PlanStore } from './lists/modlist';
import type { GameContext } from './placement';
import { relocateLoaderMods } from './relocate';
import { layoutFromPaths } from './plan/layout';
import { mergeRules } from './plan/rule-engine';
import { UE_PROFILE } from './plan/ue-profile';
import { LOADER_DRIVERS } from '../modloader/drivers';

/** What the mods service reads from the other services. */
export type ModsCore = Pick<Core, 'archives' | 'downloads' | 'events' | 'gameLocks' | 'games' | 'jobs' | 'logger' | 'modloader' | 'nexus' | 'paths' | 'settings'>;

export interface ModsContext {
    core: ModsCore;
    log: Logger;
    cache: ArchiveCache;
    plans: PlanStore;
    /** Game config downloads from nxm links waiting for the user's answer: token → the file in the temp folder. */
    configDownloads: Map<string, string>;
    /** Nexus artwork of installed mods by `<slug>:<modId>` (null: the mod has none), and games being looked up. */
    artwork: { found: Map<string, { pictureUrl: string | null; summary: string | null } | null>; lookups: Set<string> };
    resolveGame(gameId: string): Promise<{ game: ResolvedGame; ctx: GameContext }>;
    /**
     * Runs `task` while holding the game's lock (never nest calls for the same game). A mod operation
     * that was cut short earlier (see journal.ts) is undone first; when it cannot be, this throws IO.
     */
    locked<T>(gameId: string, task: () => Promise<T>): Promise<T>;
    /** Starts a job; its failure is reported through the job, never as an unhandled rejection. */
    startJob<T>(spec: JobSpec, task: (job: JobContext) => Promise<T>): JobRef;
    /** Emits `mods.changed` and refreshes game counts. */
    changed(gameId: string): void;
    /** Extracts `archivePath` and installs it (caller holds the lock, also while the user is asked something). */
    installArchive(ctx: GameContext, archivePath: string, meta: ModMetadata, job?: JobContext, range?: [number, number]): Promise<ModRecord>;
    /**
     * The two halves of installArchive for a caller that lets go of the lock while the user is asked:
     * `stage` extracts the archive (the first half of `range`), `steps` is how the install itself
     * reports to the job (the second half).
     */
    stage(archivePath: string, job?: JobContext, range?: [number, number]): Promise<StagedArchive>;
    steps(job?: JobContext, range?: [number, number]): StepProgress;
}

/**
 * `dnaInstalled`: DNA's files were found in the game. DNA mod folders are recognised when the game
 * offers DNA or DNA is there anyway (installed by hand, or switched off in the game's config).
 */
export function gameContextFor(
    game: ResolvedGame,
    logger: Logger,
    found: { dnaInstalled?: boolean; reportProblem?: (game: ResolvedGame, problem: string) => void } = {},
): GameContext {
    const p = game.paths;
    const keep = [p.root, p.project, dirname(p.binaries), p.binaries, p.content, p.paks, p.pakMods, p.logicMods, p.movies, p.splash, p.ue4ssRoot, p.ue4ssMods, p.dnaRoot, p.dnaMods, p.dnaPatches];
    return {
        gameId: game.id,
        game,
        root: p.root,
        layout: layoutFromPaths(p, game.target.projectRoot, { dnaSupported: found.dnaInstalled === true || game.modloaderSpecs.some((spec) => spec.kind === 'dna') }),
        rules: mergeRules(UE_PROFILE, game.definition.install),
        protectedDirs: new Set(keep.map((d) => resolve(d).toLowerCase())),
        logger,
        ...(found.reportProblem ? { reportProblem: (problem: string) => found.reportProblem?.(game, problem) } : {}),
    };
}

/** Reports one half of a job's `range` (extracting from `base` 0, installing from 0.5) as job progress. */
const report =
    (job: JobContext | undefined, [start, end]: [number, number], base: number) =>
    (fraction: number, detail: string): void =>
        job?.progress(start + (end - start) * (base + 0.5 * fraction), detail);

export function createModsContext(core: ModsCore): ModsContext {
    const log = core.logger.child('mods');
    const cache = new ArchiveCache({
        cacheDir: () => core.settings.get().cacheDir,
        nexus: core.nexus,
        downloads: core.downloads,
        logger: log,
    });

    /**
     * A problem with a game's mod records that the user must hear about (a damaged manifest): shown
     * the way a job's notices are, once per game and problem in this run of the app.
     */
    const reported = new Set<string>();
    const reportProblem = (game: ResolvedGame, problem: string): void => {
        const id = `${game.id}|${problem}`;
        if (reported.has(id)) return;
        reported.add(id);
        const { done } = core.jobs.start({ kind: 'repair', title: `Mod list of ${game.name}`, gameId: game.id, cancellable: false }, async (job) => job.notice(problem));
        done.catch(() => undefined);
    };

    /** Games whose leftover stash folders were looked at in this run of the app. */
    const swept = new Set<string>();
    /** Under the game's lock, before anything else touches its mods. */
    const recover = async (gameId: string): Promise<void> => {
        let ctx: GameContext;
        try {
            const game = await core.games.resolve(gameId);
            ctx = gameContextFor(game, log, { reportProblem });
        } catch {
            return; // not a game that can be worked on: the task says so itself
        }
        await recoverJournal(ctx);
        // Mods recorded in the mod folder UE4SS no longer uses follow it to the one it loads from.
        if ((await relocateLoaderMods(ctx)).changed) core.events.emit('mods.changed', { gameId });
        if (swept.has(gameId)) return;
        swept.add(gameId);
        await sweepStashes(ctx).catch((error: unknown) => log.warn(`could not clear leftover folders of ${gameId}`, error));
    };

    const stage: ModsContext['stage'] = (archivePath, job, range = [0, 1]) =>
        stageArchive({ archives: core.archives, tempDir: core.paths.tempDir }, archivePath, { signal: job?.signal, onProgress: report(job, range, 0) });

    const steps: ModsContext['steps'] = (job, range = [0, 1]) => ({
        signal: job?.signal,
        onProgress: report(job, range, 0.5),
        log: (text, level) => job?.log(text, level),
        notice: (text) => job?.notice(text),
        ...(job ? { ask: (question: Omit<JobQuestion, 'id'>) => job.ask(question) } : {}),
    });

    return {
        core,
        log,
        cache,
        plans: new PlanStore(),
        configDownloads: new Map(),
        artwork: { found: new Map(), lookups: new Set() },

        async resolveGame(gameId) {
            const game = await core.games.resolve(gameId);
            const dnaInstalled = await LOADER_DRIVERS.dna.detect(game).catch(() => false);
            return { game, ctx: gameContextFor(game, log, { dnaInstalled, reportProblem }) };
        },

        locked(gameId, task) {
            return core.gameLocks.run(gameId, async () => {
                await recover(gameId);
                return task();
            });
        },

        startJob(spec, task) {
            const { ref, done } = core.jobs.start(spec, task);
            done.catch(() => undefined);
            return ref;
        },

        changed(gameId) {
            core.events.emit('mods.changed', { gameId });
            core.games.refresh().catch((error: unknown) => log.warn('games refresh failed', error));
        },

        stage,
        steps,

        async installArchive(ctx, archivePath, meta, job, range) {
            const staged = await stage(archivePath, job, range);
            try {
                job?.throwIfCancelled();
                return await installStaged(ctx, staged, meta, steps(job, range));
            } finally {
                await staged.cleanup();
            }
        },
    };
}
