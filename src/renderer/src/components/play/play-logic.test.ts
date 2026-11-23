import { describe, expect, it } from 'vitest';
import type { Job, ManagedGame } from '@shared/types';
import { blockingJobs, launchErrorKind, launchState } from './launch-state';
import { modloaderJobs, modloaderView } from './modloader-state';
import { recentJobs } from './RecentActivity';
import { sortForStrip } from './ModsSummary';

const GAME_ID = 'palworld.steam.game';

function game(overrides: Partial<ManagedGame> = {}): ManagedGame {
    return {
        id: GAME_ID,
        gameKey: 'palworld',
        platform: 'steam',
        variant: 'game',
        name: 'Palworld',
        nexusSlug: 'palworld',
        custom: false,
        path: 'C:\\Games\\Palworld',
        valid: true,
        modloader: { state: 'installed', required: true, channel: 'stable', installedVersion: 'v3.0.1', external: false },
        installedModCount: 3,
        enabledModCount: 2,
        ...overrides,
    };
}

let seq = 0;
function job(overrides: Partial<Job> = {}): Job {
    seq++;
    return {
        id: `job-${seq}`,
        kind: 'modloader',
        title: 'Install UE4SS',
        gameId: GAME_ID,
        state: 'running',
        progress: 0.5,
        detail: 'Downloading',
        cancellable: true,
        error: null,
        log: [],
        createdAt: `2026-01-01T00:00:${String(seq).padStart(2, '0')}.000Z`,
        finishedAt: null,
        ...overrides,
    };
}

function apiError(code: string): Error {
    return Object.assign(new Error('boom'), { code });
}

describe('launchState', () => {
    it('is ready for a valid idle game', () => {
        expect(launchState({ game: game(), jobs: [], pending: false, starting: false })).toEqual({ disabled: false, reason: null, showVanilla: true });
    });

    it('blocks an invalid game before anything else', () => {
        expect(launchState({ game: game({ valid: false }), jobs: [job()], pending: true, starting: true }).reason).toBe('invalid');
    });

    it('blocks while launching or just started (no double launch)', () => {
        expect(launchState({ game: game(), jobs: [], pending: true, starting: false })).toMatchObject({ disabled: true, reason: 'launching' });
        expect(launchState({ game: game(), jobs: [], pending: false, starting: true })).toMatchObject({ disabled: true, reason: 'launching' });
    });

    it('blocks while a job changes files of this game, but not for downloads or other games', () => {
        expect(launchState({ game: game(), jobs: [job({ kind: 'install' })], pending: false, starting: false }).reason).toBe('busy');
        expect(launchState({ game: game(), jobs: [job({ kind: 'download' })], pending: false, starting: false }).reason).toBeNull();
        expect(launchState({ game: game(), jobs: [job({ kind: 'install', gameId: 'other' })], pending: false, starting: false }).reason).toBeNull();
        expect(launchState({ game: game(), jobs: [job({ kind: 'install', state: 'done' })], pending: false, starting: false }).reason).toBeNull();
    });

    it('hides "Play without mods" when no mod is enabled', () => {
        expect(launchState({ game: game({ enabledModCount: 0 }), jobs: [], pending: false, starting: false }).showVanilla).toBe(false);
    });

    it('lists queued and running blocking jobs only', () => {
        const jobs = [job({ kind: 'repair', state: 'queued' }), job({ kind: 'modlist', state: 'failed' }), job({ kind: 'modloader' })];
        expect(blockingJobs(jobs, GAME_ID).map((j) => j.kind)).toEqual(['repair', 'modloader']);
    });
});

describe('launchErrorKind', () => {
    it('maps codes to friendly kinds', () => {
        expect(launchErrorKind(apiError('GAME_INVALID'))).toBe('invalid');
        expect(launchErrorKind(apiError('GAME_NOT_FOUND'))).toBe('invalid');
        expect(launchErrorKind(apiError('BUSY'))).toBe('busy');
        expect(launchErrorKind(apiError('IO'))).toBe('other');
        expect(launchErrorKind(new Error('plain'))).toBe('other');
        expect(launchErrorKind('nope')).toBe('other');
    });
});

describe('modloaderView', () => {
    it('hides for unsupported games', () => {
        expect(modloaderView({ game: game({ modloader: { state: 'unsupported', required: false, channel: null, installedVersion: null, external: false } }), jobs: [] })).toEqual({ kind: 'hidden' });
    });

    it('maps not installed, keeping whether it is required', () => {
        const notInstalled = { state: 'notInstalled' as const, required: true, channel: 'stable' as const, installedVersion: null, external: false };
        expect(modloaderView({ game: game({ modloader: notInstalled }), jobs: [] })).toEqual({ kind: 'notInstalled', required: true, lastError: null });
        expect(modloaderView({ game: game({ modloader: { ...notInstalled, required: false } }), jobs: [] })).toMatchObject({ required: false });
    });

    it('maps installed and external installs', () => {
        expect(modloaderView({ game: game(), jobs: [] })).toEqual({ kind: 'installed', version: 'v3.0.1', channel: 'stable', external: false, lastError: null });
        const external = game({ modloader: { state: 'installed', required: true, channel: null, installedVersion: null, external: true } });
        expect(modloaderView({ game: external, jobs: [] })).toMatchObject({ kind: 'installed', external: true, version: null });
    });

    it('shows a running job for this game as installing (reinstall when already installed)', () => {
        const running = job();
        expect(modloaderView({ game: game(), jobs: [running] })).toEqual({ kind: 'installing', job: running, reinstall: true });
        const notInstalled = game({ modloader: { state: 'notInstalled', required: true, channel: 'stable', installedVersion: null, external: false } });
        expect(modloaderView({ game: notInstalled, jobs: [running] })).toMatchObject({ kind: 'installing', reinstall: false });
        expect(modloaderView({ game: notInstalled, jobs: [job({ gameId: 'other' })] }).kind).toBe('notInstalled');
        expect(modloaderView({ game: notInstalled, jobs: [job({ kind: 'install' })] }).kind).toBe('notInstalled');
    });

    it('shows the starting state between the command and the first job event', () => {
        const notInstalled = game({ modloader: { state: 'notInstalled', required: true, channel: 'stable', installedVersion: null, external: false } });
        expect(modloaderView({ game: notInstalled, jobs: [], starting: true })).toEqual({ kind: 'installing', job: null, reinstall: false });
        expect(modloaderView({ game: notInstalled, jobs: [], startedJobId: 'job-x' })).toMatchObject({ kind: 'installing', job: null });
    });

    it('surfaces the newest failure only', () => {
        const notInstalled = game({ modloader: { state: 'notInstalled', required: false, channel: 'stable', installedVersion: null, external: false } });
        const failed = job({ state: 'failed', error: { code: 'NETWORK', message: 'offline' }, finishedAt: '2026-01-01T01:00:00.000Z' });
        expect(modloaderView({ game: notInstalled, jobs: [failed] })).toMatchObject({ lastError: 'offline' });
        const later = job({ state: 'done', finishedAt: '2026-01-01T02:00:00.000Z' });
        expect(modloaderView({ game: notInstalled, jobs: [failed, later] })).toMatchObject({ lastError: null });
        expect(modloaderJobs([failed, later], GAME_ID)[0]).toBe(later);
    });
});

describe('recentJobs', () => {
    it('returns finished jobs of the game, newest first, capped', () => {
        const jobs = [
            job({ state: 'done', finishedAt: '2026-01-01T01:00:00.000Z' }),
            job({ state: 'running' }),
            job({ state: 'failed', finishedAt: '2026-01-01T03:00:00.000Z' }),
            job({ state: 'done', gameId: 'other', finishedAt: '2026-01-01T04:00:00.000Z' }),
            job({ state: 'cancelled', finishedAt: '2026-01-01T02:00:00.000Z' }),
        ];
        expect(recentJobs(jobs, GAME_ID).map((j) => j.state)).toEqual(['failed', 'cancelled', 'done']);
        expect(recentJobs(jobs, GAME_ID, 1)).toHaveLength(1);
    });
});

describe('sortForStrip', () => {
    it('sorts by name, case-insensitively, regardless of enabled state', () => {
        const mods = [{ name: 'b', enabled: true }, { name: 'A', enabled: false }, { name: 'c', enabled: true }] as unknown as Parameters<typeof sortForStrip>[0];
        expect(sortForStrip(mods).map((m) => m.name)).toEqual(['A', 'b', 'c']);
    });
});
