/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/data/jobs.test.ts
*
* Tests for which job belongs to which mod, file or page (read from Job.subject), and for the list
* of installs that were asked for but have no job yet.
*
*/
import { beforeEach, describe, expect, it } from 'vitest';
import type { Job } from '@shared/types';
import { installKey, installedModJobs, isJobActive, jobInstallsNexusFile, jobInstallsNexusMod, jobModKey, modJob, nexusModJob, useStartingInstalls } from './jobs';

const GAME = 'palworld.steam.game';
let seq = 0;
const job = (subject: Job['subject'], overrides: Partial<Job> = {}): Job => ({
    id: `job-${++seq}`, kind: 'install', subject, title: 'Job', gameId: GAME, state: 'running', progress: 0.5, detail: null, cancellable: true, error: null,
    log: [], notices: [], question: null, createdAt: '2026-01-01T00:00:00.000Z', finishedAt: null, ...overrides,
});
const install = (modId: number, fileId: number, overrides: Partial<Job> = {}) => job({ kind: 'nexusFile', gameId: GAME, modId, fileId }, overrides);
const repair = (modKey: string, overrides: Partial<Job> = {}) => job({ kind: 'mod', gameId: GAME, modKey }, { kind: 'repair', ...overrides });
const list = (files: { modId: number; fileId: number }[]) => job({ kind: 'modList', gameId: GAME, files }, { kind: 'modlist' });

describe('job subjects', () => {
    it('counts only a running job as active', () => {
        expect(isJobActive(install(1, 10))).toBe(true);
        for (const state of ['done', 'failed', 'cancelled'] as const) expect(isJobActive(install(1, 10, { state }))).toBe(false);
        expect(isJobActive(null)).toBe(false);
    });

    it('matches one file exactly, and a whole page only when asked for the page', () => {
        const one = install(5, 50);
        expect(jobInstallsNexusFile(one, GAME, 5, 50)).toBe(true);
        expect(jobInstallsNexusFile(one, GAME, 5, 51)).toBe(false);
        expect(jobInstallsNexusFile(one, 'other', 5, 50)).toBe(false);
        expect(jobInstallsNexusMod(one, GAME, 5)).toBe(true);
        expect(jobInstallsNexusMod(one, GAME, 6)).toBe(false);
        expect(jobInstallsNexusMod(one, 'other', 5)).toBe(false);
        // A mod list counts for its files only where lists are asked for.
        const applying = list([{ modId: 7, fileId: 70 }]);
        expect(jobInstallsNexusMod(applying, GAME, 7)).toBe(false);
        expect(jobInstallsNexusMod(applying, GAME, 7, true)).toBe(true);
        expect(nexusModJob([applying], GAME, 7)).toBe(applying);
        expect(nexusModJob([install(5, 50, { state: 'done' })], GAME, 5)).toBeNull();
    });

    it('reads the mod a repair or local install works on', () => {
        const fixing = repair('nexus:5');
        expect(jobModKey(fixing, GAME)).toBe('nexus:5');
        expect(jobModKey(fixing, 'other')).toBeNull();
        expect(jobModKey(install(5, 50), GAME)).toBeNull();
        expect(modJob([fixing], GAME, 'nexus:5')).toBe(fixing);
        expect(modJob([fixing], GAME, 'nexus:6')).toBeNull();
        expect(modJob([repair('nexus:5', { state: 'done' })], GAME, 'nexus:5')).toBeNull();
    });
});

describe('installedModJobs', () => {
    const main = { key: 'nexus:5', nexus: { modId: 5, fileId: 50 } };
    const extra = { key: 'nexus:5:52', nexus: { modId: 5, fileId: 52 } };
    const other = { key: 'nexus:6', nexus: { modId: 6, fileId: 60 } };
    const local = { key: 'local:thing', nexus: null };
    const mods = [main, extra, other, local];
    const keys = (jobs: Job[], updates?: Map<string, { latestFileId: number }>) => [...installedModJobs(jobs, GAME, mods, updates).keys()];

    it('gives a reinstall to the mod that has the file, never to every file of the page', () => {
        expect(keys([install(5, 52)])).toEqual(['nexus:5:52']);
        expect(keys([install(5, 50)])).toEqual(['nexus:5']);
    });

    it('gives an update to the mod it updates, and any other file of the page to the main file', () => {
        expect(keys([install(5, 53)], new Map([['nexus:5:52', { latestFileId: 53 }]]))).toEqual(['nexus:5:52']);
        expect(keys([install(5, 53)])).toEqual(['nexus:5']);
        // A page with no installed file has no card to show it on.
        expect(keys([install(9, 90)])).toEqual([]);
    });

    it('gives a repair or local install to its own mod, and a mod list to each mod it installs', () => {
        expect(keys([repair('local:thing')])).toEqual(['local:thing']);
        expect(
            keys([
                list([
                    { modId: 5, fileId: 50 },
                    { modId: 6, fileId: 61 },
                ]),
            ]).sort(),
        ).toEqual(['nexus:5', 'nexus:6']);
    });

    it('leaves out finished jobs and other games', () => {
        expect(keys([install(5, 50, { state: 'done' }), repair('nexus:6', { state: 'failed' })])).toEqual([]);
        expect(keys([job({ kind: 'nexusFile', gameId: 'other', modId: 5, fileId: 50 })])).toEqual([]);
    });
});

describe('starting installs', () => {
    beforeEach(() => useStartingInstalls.setState({ keys: {} }));

    it('lets a file start once until it is ended', () => {
        const { begin, end } = useStartingInstalls.getState();
        const key = installKey(GAME, 5, 50);
        expect(begin(key)).toBe(true);
        expect(begin(key)).toBe(false);
        expect(begin(installKey(GAME, 5, 51))).toBe(true);
        end(key);
        expect(begin(key)).toBe(true);
    });
});
