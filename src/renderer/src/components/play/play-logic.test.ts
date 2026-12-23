/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/play/play-logic.test.ts
* 
* Tests for the launch button state and modloader state logic used on the Play screen.
* 
*/
import { describe, expect, it } from 'vitest';
import type { Job, ManagedGame, ModloaderKind, ModloaderStatus } from '@shared/types';
import { translate } from '@/i18n';
import type { MessageKey, MessageVars } from '@/i18n';
import { blockingJobs, launchErrorKind, launchState } from './launch-state';
import { jobInstallsNexusFile, jobLoaderKind, nexusFileJob } from '@/data/jobs';
import { modloaderFacts, modloaderJobs, modloaderView } from '../modloaders/modloader-state';
import type { ModloaderView } from '../modloaders/modloader-state';

const GAME_ID = 'palworld.steam.game';

function loader(kind: ModloaderKind, overrides: Partial<ModloaderStatus> = {}): ModloaderStatus {
    return { kind, state: 'notInstalled', required: true, installedVersion: null, installedFrom: null, external: false, needsNexusLink: false, nexusUrl: null, ...overrides };
}

const t = (key: MessageKey, vars?: MessageVars) => translate('en', key, vars);
/** The facts line as text, emphasised parts marked with *…*. */
const factsText = (view: ModloaderView) =>
    modloaderFacts(view, t)
        .filter((p) => p !== null && p !== undefined && p !== '')
        .map((p) => (typeof p === 'object' && p !== null && 'em' in p ? `*${String(p.em)}*` : String(p)))
        .join(' · ');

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
        modloaders: [loader('ue4ss', { state: 'installed', installedVersion: 'v3.0.1', installedFrom: 'github' })],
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
        notices: [],
        question: null,
        createdAt: `2026-01-01T00:00:${String(seq).padStart(2, '0')}.000Z`,
        finishedAt: null,
        // What main sets on a loader install; `dna` below makes it the other loader's.
        subject: { kind: 'modloader', gameId: overrides.gameId ?? GAME_ID, loader: 'ue4ss', part: null },
        ...overrides,
    };
}

const dna = (overrides: Partial<Job> = {}): Job => job({ title: 'Install DNA', subject: { kind: 'modloader', gameId: GAME_ID, loader: 'dna', part: null }, ...overrides });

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

    it('lists running blocking jobs only', () => {
        const jobs = [job({ kind: 'repair' }), job({ kind: 'modlist', state: 'failed' }), job({ kind: 'modloader' })];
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
    const view = (status: ModloaderStatus, extra: Partial<Parameters<typeof modloaderView>[0]> = {}, g = game({ modloaders: [status] })) =>
        modloaderView({ game: g, status, jobs: [], ...extra });

    it('maps not installed, keeping whether it is required', () => {
        expect(view(loader('ue4ss'))).toEqual({ state: 'notInstalled', kind: 'ue4ss', required: true, nexusLink: null, failure: null });
        expect(view(loader('dna', { required: false }))).toMatchObject({ kind: 'dna', required: false });
    });

    it('maps installed and external installs', () => {
        const status = loader('ue4ss', { state: 'installed', installedVersion: 'v3.0.1', installedFrom: 'github' });
        expect(view(status)).toEqual({ state: 'installed', kind: 'ue4ss', version: 'v3.0.1', from: 'github', external: false, nexusLink: null, failure: null });
        expect(view(loader('ue4ss', { state: 'installed', external: true }))).toMatchObject({ state: 'installed', external: true, version: null });
    });

    it('sends the user to Nexus when the account cannot download directly, or after a premium failure', () => {
        const url = 'https://www.nexusmods.com/site/mods/1204';
        expect(view(loader('dna', { needsNexusLink: true, nexusUrl: url }))).toMatchObject({ nexusLink: url });
        // No page to send them to: plain install.
        expect(view(loader('dna', { needsNexusLink: true }))).toMatchObject({ nexusLink: null });
        expect(view(loader('dna', { nexusUrl: url }))).toMatchObject({ nexusLink: null });
        const premium = { code: 'NEXUS_PREMIUM_REQUIRED', message: '403' };
        expect(view(loader('dna', { nexusUrl: url }), { commandError: premium })).toMatchObject({ nexusLink: url, failure: premium });
        const failedJob = dna({ state: 'failed', error: premium });
        const g = game({ modloaders: [loader('dna', { nexusUrl: url })] });
        expect(view(loader('dna', { nexusUrl: url }), { jobs: [failedJob] }, g)).toMatchObject({ nexusLink: url });
    });

    it('shows a running job for this loader as installing (reinstall when already installed)', () => {
        const running = job();
        const installed = loader('ue4ss', { state: 'installed', installedVersion: 'v3.0.1' });
        expect(view(installed, { jobs: [running] })).toEqual({ state: 'installing', kind: 'ue4ss', job: running, reinstall: true });
        expect(view(loader('ue4ss'), { jobs: [running] })).toMatchObject({ state: 'installing', reinstall: false });
        expect(view(loader('ue4ss'), { jobs: [job({ gameId: 'other' })] }).state).toBe('notInstalled');
        expect(view(loader('ue4ss'), { jobs: [job({ kind: 'install' })] }).state).toBe('notInstalled');
    });

    it('keeps the jobs of two loaders apart, by what the job says it installs', () => {
        const g = game({ modloaders: [loader('ue4ss'), loader('dna')] });
        const dnaJob = dna({ title: 'Mod loader' });
        expect(view(loader('ue4ss'), { jobs: [dnaJob] }, g).state).toBe('notInstalled');
        expect(view(loader('dna'), { jobs: [dnaJob] }, g).state).toBe('installing');
        // A job that names no loader belongs to neither, whatever its title.
        const unnamed = job({ title: 'Install DNA for Palworld', subject: null });
        expect(view(loader('dna'), { jobs: [unnamed] }, g).state).toBe('notInstalled');
        expect(view(loader('ue4ss'), { jobs: [unnamed] }, g).state).toBe('notInstalled');
    });

    it('reads the loader from the job subject only', () => {
        expect(jobLoaderKind(dna())).toBe('dna');
        expect(jobLoaderKind(job())).toBe('ue4ss');
        expect(jobLoaderKind({ subject: null })).toBeNull();
        expect(jobLoaderKind({})).toBeNull();
        expect(jobLoaderKind({ subject: { kind: 'mod', gameId: GAME_ID, modKey: 'local:dna' } })).toBeNull();
    });

    it('shows the starting state between the command and the first job event', () => {
        expect(view(loader('dna'), { starting: true })).toEqual({ state: 'installing', kind: 'dna', job: null, reinstall: false });
        expect(view(loader('dna'), { startedJobId: 'job-x' })).toMatchObject({ state: 'installing', job: null });
    });

    it('surfaces the newest failure only', () => {
        const status = loader('ue4ss', { required: false });
        const failed = job({ state: 'failed', error: { code: 'NETWORK', message: 'offline' }, finishedAt: '2026-01-01T01:00:00.000Z' });
        expect(view(status, { jobs: [failed] })).toMatchObject({ failure: { code: 'NETWORK', message: 'offline' } });
        const later = job({ state: 'done', finishedAt: '2026-01-01T02:00:00.000Z' });
        expect(view(status, { jobs: [failed, later] })).toMatchObject({ failure: null });
        expect(modloaderJobs([failed, later], game(), 'ue4ss')[0]).toBe(later);
    });
});

describe('nexus file jobs', () => {
    const install = (modId: number, fileId: number, overrides: Partial<Job> = {}): Job => job({ kind: 'install', subject: { kind: 'nexusFile', gameId: GAME_ID, modId, fileId }, ...overrides });
    const list = job({ kind: 'modlist', subject: { kind: 'modList', gameId: GAME_ID, files: [{ modId: 7, fileId: 70 }] } });

    it('matches a file, and never another file or game', () => {
        const one = install(5, 50);
        expect(jobInstallsNexusFile(one, GAME_ID, 5, 50)).toBe(true);
        expect(jobInstallsNexusFile(one, GAME_ID, 5, 51)).toBe(false);
        expect(jobInstallsNexusFile(one, 'other', 5, 50)).toBe(false);
        expect(jobInstallsNexusFile(job(), GAME_ID, 5, 50)).toBe(false);
        expect(jobInstallsNexusFile(list, GAME_ID, 7, 70)).toBe(false);
        expect(jobInstallsNexusFile(list, GAME_ID, 7, 70, true)).toBe(true);
    });

    it('prefers the running job (a mod list included), then the newest finished install', () => {
        const failed = install(5, 50, { state: 'failed' });
        const done = install(5, 50, { state: 'done' });
        expect(nexusFileJob([failed, done], GAME_ID, 5, 50)).toBe(done);
        const running = install(5, 50);
        expect(nexusFileJob([running, failed, done], GAME_ID, 5, 50)).toBe(running);
        expect(nexusFileJob([list], GAME_ID, 7, 70)).toBe(list);
        // A finished list says nothing about one file (its error is the list's).
        expect(nexusFileJob([{ ...list, state: 'failed' }], GAME_ID, 7, 70)).toBeNull();
        expect(nexusFileJob([running], GAME_ID, 5, 51)).toBeNull();
    });
});

describe('modloaderFacts', () => {
    const kinds: ModloaderKind[] = ['ue4ss', 'dna'];
    it.each(kinds)('maps every state of %s to text', (kind) => {
        expect(factsText({ state: 'notInstalled', kind, required: true, nexusLink: null, failure: null })).toBe('*Not installed* · Most mods for this game need it!');
        expect(factsText({ state: 'notInstalled', kind, required: false, nexusLink: null, failure: null })).toBe('Not installed · Only needed when a mod’s page says so');
        expect(factsText({ state: 'installing', kind, job: null, reinstall: false })).toBe('*Installing…* · Starting install…');
        expect(factsText({ state: 'installing', kind, job: job({ progress: null, detail: null }), reinstall: true })).toBe('*Reinstalling…*');
        expect(factsText({ state: 'installing', kind, job: job({ progress: 0.42, detail: 'Downloading 4 / 10 MB' }), reinstall: false })).toBe('*Installing…* · Downloading 4 / 10 MB · 42%');
        const installed = { state: 'installed' as const, kind, external: false, nexusLink: null, failure: null };
        expect(factsText({ ...installed, version: '1.2.0', from: 'github' })).toBe('*Installed* · 1.2.0 · from GitHub');
        expect(factsText({ ...installed, version: 'v3', from: 'nexus' })).toBe('*Installed* · v3 · from Nexus Mods');
        expect(factsText({ ...installed, version: null, from: 'url' })).toBe('*Installed* · unknown version · from a direct link');
        expect(factsText({ ...installed, version: null, from: null, external: true })).toBe('*Installed* · Installed outside UE Mod Hub');
    });
});
