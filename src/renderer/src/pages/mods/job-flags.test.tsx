/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/mods/job-flags.test.tsx
*
* Tests for what a running job and a file check show on installed mods: install progress on the one
* card the job is about, a problem flag that goes once the mod's files were replaced, a Repair block
* that stays busy for as long as its job runs, and one install per file however fast it is pressed
* or from wherever (a row's Update and Update All in Check for Updates included).
*
*/
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import type { InstalledMod, Job, ManagedGame } from '@shared/types';
import { ManageInstalled } from '@/components/mods/ManageInstalled';
import { NexusInstallButton } from '@/components/mods/NexusInstallButton';
import { ConfirmHost } from '@/components/ui/ConfirmDialog';
import { createQueryClient, installKey, queryKeys, useChecks, useStartingInstalls } from '@/data';
import { act, cleanup, render } from '@/test/render';
import { currentReports } from './installed-logic';
import { InstalledView } from './InstalledView';

const game: ManagedGame = {
    id: 'palworld.steam.game',
    gameKey: 'palworld',
    platform: 'steam',
    variant: 'game',
    name: 'Palworld',
    nexusSlug: 'palworld',
    custom: false,
    path: 'C:\\Games\\Palworld',
    valid: true,
    modloaders: [],
    installedModCount: 2,
    enabledModCount: 2,
    buildId: '200',
};

const installed = (key: string, name: string, fileId: number, installedAt = '2025-01-01T00:00:00Z'): InstalledMod => ({
    key, source: 'nexus', name, version: '1.0', enabled: true, target: 'pakMods', nexus: { modId: 5, fileId },
    archiveName: 'a.zip', archiveAvailable: true, installedAt, fileCount: 1, gameBuild: '200', files: ['Pal/a.pak'], pictureUrl: null, summary: null,
});
const main = installed('nexus:5', 'Main File Mod', 50);
const extra = installed('nexus:5:52', 'Extra Pages', 52);

const running = (subject: Job['subject'], kind: Job['kind'] = 'install'): Job => ({
    id: `job-${kind}`, kind, subject, title: 'Job', gameId: game.id, state: 'running', progress: null, detail: null, cancellable: true, error: null,
    log: [], notices: [], question: null, createdAt: '2026-01-01T00:00:00.000Z', finishedAt: null,
});

const ctx = { game, hasKey: true, isPremium: true, nxmLinks: true, installed: new Map(), installedFiles: new Map(), cached: new Set<string>() };

let client: QueryClient;
let asked: string[];
let values: Record<string, unknown>;

beforeEach(() => {
    asked = [];
    values = { 'mods.list': [main, extra], 'jobs.list': [] };
    (window as unknown as { api: unknown }).api = {
        invoke: async (command: string) => {
            asked.push(command);
            return { ok: true, value: values[command] ?? null };
        },
        on: () => () => undefined,
        pathForFile: () => '',
    };
    client = createQueryClient();
    useChecks.setState({ updates: {}, verify: {}, loaders: {}, openFor: null });
    useStartingInstalls.setState({ keys: {} });
});
afterEach(cleanup);

const flush = async () => {
    for (let i = 0; i < 6; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
};
const wrap = (ui: ReactNode) => (
    <QueryClientProvider client={client}>
        <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
);
const view = () => wrap(<InstalledView game={game} ctx={ctx} onOpenDetails={() => undefined} onInstallFile={() => undefined} onBrowse={() => undefined} picking={false} />);
const count = (text: string) => (document.body.textContent ?? '').split(text).length - 1;
const button = (label: string) => [...document.body.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === label || b.querySelector('.umh-blk-title')?.textContent?.trim() === label);

describe('installed cards and jobs', () => {
    it('shows an install on the card of the file being installed, not on every file of the mod page', async () => {
        values['jobs.list'] = [running({ kind: 'nexusFile', gameId: game.id, modId: 5, fileId: 52 })];
        render(view());
        await flush();
        expect(count('Installing…')).toBe(1);
        // The other file of the same page still says what it is.
        expect(count('Installed · v1.0')).toBe(1);
    });

    it('shows a repair on its own mod only', async () => {
        values['jobs.list'] = [running({ kind: 'mod', gameId: game.id, modKey: 'nexus:5' }, 'repair')];
        render(view());
        await flush();
        expect(count('Installing…')).toBe(1);
        expect(count('Installed · v1.0')).toBe(1);
    });
});

describe('problem flags after a file check', () => {
    const report = (modKey: string) => ({ modKey, name: modKey, ok: false, missing: ['Pal/a.pak'], modified: [] });

    it('drops the report of a mod installed again since the check, or gone, and keeps the others', () => {
        const checkedAt = Date.parse('2026-01-01T00:00:00Z');
        const reports = [report('nexus:5'), report('nexus:5:52'), report('nexus:9')];
        const again = installed('nexus:5', 'Main File Mod', 51, '2026-01-01T00:05:00Z');
        expect(currentReports(reports, [again, extra], checkedAt)?.map((r) => r.modKey)).toEqual(['nexus:5:52']);
        // Nothing to drop: the same list, so what is built from it stays as it is.
        const same = reports.slice(0, 2);
        expect(currentReports(same, [main, extra], checkedAt)).toBe(same);
        expect(currentReports(undefined, [main], checkedAt)).toBeUndefined();
    });

    it('clears a mod’s problem flag when the mod is updated or reinstalled, without another check', async () => {
        values['mods.verify'] = [report('nexus:5'), report('nexus:5:52')];
        useChecks.setState({ verify: { [game.id]: true } });
        render(view());
        await flush();
        expect(count('1 file missing')).toBe(2);
        const checks = asked.filter((c) => c === 'mods.verify').length;

        // The main file is installed again (what main's mods.changed makes the list reload to).
        values['mods.list'] = [installed('nexus:5', 'Main File Mod', 51, new Date(Date.now() + 60_000).toISOString()), extra];
        await act(async () => void client.invalidateQueries({ queryKey: queryKeys.command('mods.list', { gameId: game.id }) }));
        await flush();
        expect(count('1 file missing')).toBe(1);
        expect(asked.filter((c) => c === 'mods.verify')).toHaveLength(checks);
    });
});

describe('repair while its job runs', () => {
    const manage = () => wrap(<ManageInstalled gameId={game.id} mod={main} />);

    it('keeps the Repair block busy for as long as a job works on the mod', async () => {
        values['jobs.list'] = [running({ kind: 'mod', gameId: game.id, modKey: main.key }, 'repair')];
        render(manage());
        await flush();
        expect(button('Repair')?.disabled).toBe(true);
        expect(button('Repair')?.getAttribute('aria-busy')).toBe('true');
    });

    it('is ready again when the job is another mod’s or has finished', async () => {
        values['jobs.list'] = [running({ kind: 'mod', gameId: game.id, modKey: extra.key }, 'repair'), { ...running({ kind: 'mod', gameId: game.id, modKey: main.key }, 'install'), state: 'done' }];
        render(manage());
        await flush();
        expect(button('Repair')?.disabled).toBe(false);
    });

    it('keeps the row’s Repair busy in Check for Updates too', async () => {
        values['mods.verify'] = [{ modKey: 'nexus:5', name: 'Main File Mod', ok: false, missing: ['Pal/a.pak'], modified: [] }];
        values['jobs.list'] = [running({ kind: 'mod', gameId: game.id, modKey: 'nexus:5' }, 'repair')];
        render(view());
        await flush();
        await act(async () => button('Check for Updates')?.click());
        await flush();
        const repair = button('Repair Main File Mod');
        expect(repair).toBeDefined();
        expect(repair?.disabled).toBe(true);
    });
});

describe('installing a Nexus file', () => {
    it('starts one install however fast the block is pressed', async () => {
        values['mods.installNexus'] = { jobId: 'job-1' };
        render(wrap(<NexusInstallButton ctx={ctx} modId={5} fileId={53} />));
        await flush();
        const install = button('Install');
        expect(install).toBeDefined();
        await act(async () => {
            install?.click();
            install?.click();
        });
        await flush();
        expect(asked.filter((c) => c === 'mods.installNexus')).toHaveLength(1);
    });

    it('can be started again once its job is over', async () => {
        values['mods.installNexus'] = { jobId: 'job-1' };
        render(wrap(<NexusInstallButton ctx={ctx} modId={5} fileId={53} />));
        await flush();
        await act(async () => button('Install')?.click());
        await flush();
        // The job is not in the list (it finished and was cleared): the file is no longer starting.
        expect(useStartingInstalls.getState().keys).toEqual({});
        await act(async () => button('Install')?.click());
        await flush();
        expect(asked.filter((c) => c === 'mods.installNexus')).toHaveLength(2);
    });

    it('does not show the last finished job’s progress while a new install starts', async () => {
        values['jobs.list'] = [{ ...running({ kind: 'nexusFile', gameId: game.id, modId: 5, fileId: 53 }), state: 'done', progress: 1, finishedAt: '2026-01-01T00:01:00.000Z' }];
        useStartingInstalls.setState({ keys: { [installKey(game.id, 5, 53)]: true } });
        render(wrap(<NexusInstallButton ctx={ctx} modId={5} fileId={53} />));
        await flush();
        expect(count('Installing…')).toBe(1);
        expect(count('100')).toBe(0);
    });
});

describe('Update and Update All in Check for Updates', () => {
    const update = (mod: InstalledMod, latestFileId: number) => ({ modKey: mod.key, name: mod.name, modId: 5, installedVersion: '1.0', installedFileId: mod.nexus?.fileId ?? 0, latestVersion: '2.0', latestFileId, latestFileName: 'Main' });
    const loaderUpdate = { kind: 'ue4ss', part: null, name: 'UE4SS', installedVersion: 'v3.0.1', latestVersion: 'v3.0.2', state: 'update', needsNexusLink: false, nexusUrl: null, error: null };
    let installs: number[];

    /** Like main: a started install is a running job in the list. */
    const startJobs = () => {
        installs = [];
        const add = (job: Job) => {
            values['jobs.list'] = [...(values['jobs.list'] as Job[]), job];
            return { ok: true, value: { jobId: job.id } };
        };
        (window as unknown as { api: { invoke: unknown } }).api.invoke = async (command: string, args?: { modId: number; fileId: number }) => {
            asked.push(command);
            if (command === 'mods.installNexus' && args) {
                installs.push(args.fileId);
                return add({ ...running({ kind: 'nexusFile', gameId: game.id, modId: args.modId, fileId: args.fileId }), id: `job-${args.fileId}` });
            }
            if (command === 'modloader.install') return add({ ...running({ kind: 'modloader', gameId: game.id, loader: 'ue4ss', part: null }, 'modloader'), id: 'job-loader' });
            return { ok: true, value: values[command] ?? null };
        };
    };
    const open = async () => {
        values['mods.checkUpdates'] = [update(main, 60), update(extra, 62)];
        render(
            wrap(
                <>
                    <InstalledView game={game} ctx={ctx} onOpenDetails={() => undefined} onInstallFile={() => undefined} onBrowse={() => undefined} picking={false} />
                    <ConfirmHost />
                </>,
            ),
        );
        await flush();
        await act(async () => button('Check for Updates')?.click());
        await flush();
    };
    const press = async (label: string) => {
        expect(button(label), label).toBeDefined();
        await act(async () => button(label)?.click());
        await flush();
    };

    it('installs a file once when its row’s Update is pressed and then Update All', async () => {
        startJobs();
        await open();
        const row = 'Update Main File Mod to v2.0';
        await act(async () => {
            button(row)?.click();
            button(row)?.click();
        });
        await flush();
        expect(installs).toEqual([60]);
        // The row is busy with its job; Update All leaves that file to it.
        expect(button(row)).toBeUndefined();
        await press('Update All');
        await press('Install 2 updates');
        expect(installs).toEqual([60, 62]);
        expect(useStartingInstalls.getState().keys).toEqual({ [installKey(game.id, 5, 60)]: true, [installKey(game.id, 5, 62)]: true });
    });

    it('keeps the rows busy while Update All waits for a loader, then installs each file once', async () => {
        startJobs();
        values['modloader.checkUpdates'] = [loaderUpdate];
        await open();
        await press('Update All');
        await press('Install 3 updates');
        // The loader installs first; the mods wait, and their own Update cannot start them meanwhile.
        expect(asked.filter((c) => c === 'modloader.install')).toHaveLength(1);
        expect(installs).toEqual([]);
        expect(button('Update Main File Mod to v2.0')).toBeUndefined();
        expect(button('Update Extra Pages to v2.0')).toBeUndefined();

        values['jobs.list'] = (values['jobs.list'] as Job[]).map((job) => ({ ...job, state: 'done', finishedAt: '2026-01-01T00:01:00.000Z' }));
        await act(async () => void client.setQueryData(queryKeys.command('jobs.list'), values['jobs.list']));
        await flush();
        expect(installs).toEqual([60, 62]);
        expect(asked.filter((c) => c === 'modloader.install')).toHaveLength(1);
    });

    it('waits for a loader install already running instead of starting it again', async () => {
        startJobs();
        values['modloader.checkUpdates'] = [loaderUpdate];
        values['jobs.list'] = [{ ...running({ kind: 'modloader', gameId: game.id, loader: 'ue4ss', part: null }, 'modloader'), id: 'job-loader' }];
        await open();
        await press('Update All');
        await press('Install 3 updates');
        expect(asked.filter((c) => c === 'modloader.install')).toHaveLength(0);
        expect(installs).toEqual([]);
        values['jobs.list'] = (values['jobs.list'] as Job[]).map((job) => ({ ...job, state: 'done', finishedAt: '2026-01-01T00:01:00.000Z' }));
        await act(async () => void client.setQueryData(queryKeys.command('jobs.list'), values['jobs.list']));
        await flush();
        expect(installs).toEqual([60, 62]);
    });
});
