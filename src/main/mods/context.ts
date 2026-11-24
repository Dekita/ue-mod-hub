/** Shared plumbing of the mods service: game contexts, locking, jobs and change notification. */
import { dirname, resolve } from 'node:path';
import type { JobRef } from '@shared/types';
import type { Core, JobContext, JobSpec, Logger, ResolvedGame } from '../core';
import { ArchiveCache } from './cache';
import { installStaged, stageArchive } from './installer';
import type { ModMetadata } from './installer';
import type { ModRecord } from './manifest';
import { PlanStore } from './modlist';
import { KeyedMutex } from './mutex';
import type { GameContext } from './placement';
import { layoutFromPaths } from './rules';

export interface ModsContext {
    core: Core;
    log: Logger;
    cache: ArchiveCache;
    plans: PlanStore;
    resolveGame(gameId: string): Promise<{ game: ResolvedGame; ctx: GameContext }>;
    /** Runs `task` while holding the game's lock (never nest calls for the same game). */
    locked<T>(gameId: string, task: () => Promise<T>): Promise<T>;
    /** Starts a job; its failure is reported through the job, never as an unhandled rejection. */
    startJob<T>(spec: JobSpec, task: (job: JobContext) => Promise<T>): JobRef;
    /** Emits `mods.changed` and refreshes game counts. */
    changed(gameId: string): void;
    /** Extracts `archivePath` and installs it (caller holds the lock). */
    installArchive(ctx: GameContext, archivePath: string, meta: ModMetadata, job?: JobContext, range?: [number, number]): Promise<ModRecord>;
}

export function gameContextFor(game: ResolvedGame, logger: Logger): GameContext {
    const p = game.paths;
    const keep = [p.root, p.project, dirname(p.binaries), p.binaries, p.content, p.paks, p.pakMods, p.logicMods, p.movies, p.splash, p.ue4ssRoot, p.ue4ssMods, p.dnaRoot, p.dnaMods, p.dnaPatches];
    return {
        gameId: game.id,
        root: p.root,
        layout: layoutFromPaths(p, game.target.projectRoot, { dnaSupported: game.modloaderSpecs.some((spec) => spec.kind === 'dna') }),
        protectedDirs: new Set(keep.map((d) => resolve(d).toLowerCase())),
        logger,
    };
}

export function createModsContext(core: Core): ModsContext {
    const log = core.logger.child('mods');
    const mutex = new KeyedMutex();
    const cache = new ArchiveCache({
        cacheDir: () => core.settings.get().cacheDir,
        nexus: core.nexus,
        downloads: core.downloads,
        logger: log,
    });

    return {
        core,
        log,
        cache,
        plans: new PlanStore(),

        async resolveGame(gameId) {
            const game = await core.games.resolve(gameId);
            return { game, ctx: gameContextFor(game, log) };
        },

        locked(gameId, task) {
            return mutex.run(gameId, task);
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

        async installArchive(ctx, archivePath, meta, job, range = [0, 1]) {
            const [start, end] = range;
            const span = end - start;
            const report = (base: number, weight: number) => (fraction: number, detail: string) =>
                job?.progress(start + span * (base + weight * fraction), detail);
            const staged = await stageArchive({ archives: core.archives, tempDir: core.paths.tempDir }, archivePath, {
                signal: job?.signal,
                onProgress: report(0, 0.5),
            });
            try {
                job?.throwIfCancelled();
                return await installStaged(ctx, staged, meta, {
                    signal: job?.signal,
                    onProgress: report(0.5, 0.5),
                    log: (text) => job?.log(text),
                });
            } finally {
                await staged.cleanup();
            }
        },
    };
}
