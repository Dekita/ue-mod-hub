/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/lib/mock-jobs.test.ts
*
* The browser mock can raise what a real job raises: a question the job waits on, and notices on a
* finished job (window.umhMock.question() / .notice(), ?mock=question / ?mock=notice). It can also fail
* the first download from an nxm link (window.umhMock.nxmFail(), ?mock=nxmfail). Its jobs, links and
* file check behave like the app's where a screen depends on it (see "like the app").
*
*/
// @vitest-environment jsdom
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PreloadApi } from '@shared/contract';
import type { CollectionPlan, CollectionSwitchOutcome, InstalledMod, Job, NxmRequest, SavedCollection } from '@shared/types';
import { installMockApi } from './mock-api';

type Mock = { question: () => { jobId: string }; notice: () => { jobId: string }; nxm: () => void; nxmFail: () => void; state: { pendingNxm: NxmRequest[]; busyNxm: Set<string> } };
let api: PreloadApi;
let mock: Mock;
const jobs = new Map<string, Job>();
const links: NxmRequest[] = [];
const modsChanged: string[] = [];
const PALWORLD = 'palworld.steam.game';

beforeAll(() => {
    vi.useFakeTimers();
    installMockApi();
    api = (window as unknown as { api: PreloadApi }).api;
    mock = (window as unknown as { umhMock: Mock }).umhMock;
    api.on('jobs.updated', (job) => void jobs.set(job.id, job));
    api.on('nxm.received', (request) => void links.push(request));
    api.on('mods.changed', ({ gameId }) => void modsChanged.push(gameId));
});
afterAll(() => vi.useRealTimers());

/** A command through the mock's own (timed) latency. */
async function invoke(command: string, args: unknown) {
    const call = (api.invoke as unknown as (command: string, args: unknown) => Promise<{ ok: boolean; value?: unknown }>)(command, args);
    await vi.advanceTimersByTimeAsync(500);
    return call;
}

/** A command the mock takes its time over (planning or switching a collection). */
async function slow(command: string, args: unknown) {
    const call = (api.invoke as unknown as (command: string, args: unknown) => Promise<{ ok: boolean; value?: unknown }>)(command, args);
    await vi.advanceTimersByTimeAsync(1500);
    return call;
}

describe('mock jobs', () => {
    it('asks a question half way, waits for the answer, then finishes', async () => {
        const { jobId } = mock.question();
        await vi.advanceTimersByTimeAsync(4000);
        const asking = jobs.get(jobId);
        expect(asking?.state).toBe('running');
        expect(asking?.question).toMatchObject({ defaultChoice: 'replace', choices: [{ id: 'replace' }, { id: 'keep' }] });
        expect(asking?.question?.details.length).toBeGreaterThan(0);

        // However long the user takes, the job does not move on by itself.
        await vi.advanceTimersByTimeAsync(60_000);
        expect(jobs.get(jobId)?.state).toBe('running');
        expect(jobs.get(jobId)?.question).not.toBeNull();

        expect(await invoke('jobs.answer', { jobId, questionId: asking?.question?.id, choice: 'keep' })).toMatchObject({ ok: true });
        expect(jobs.get(jobId)?.question).toBeNull();
        await vi.advanceTimersByTimeAsync(6000);
        expect(jobs.get(jobId)?.state).toBe('done');
    });

    it('fails the first download from an nxm link, which comes back and works the second time', async () => {
        mock.nxmFail();
        mock.nxm();
        const link = links[0] as NxmRequest;
        const pending = async () => ((await invoke('nxm.pending', undefined)).value as NxmRequest[]).map((r) => r.token);
        const install = async () => ((await invoke('mods.installNexus', { gameId: link.gameId, modId: link.modId, fileId: link.fileId, nxmToken: link.token })).value as { jobId: string }).jobId;
        expect(await pending()).toEqual([link.token]);

        const first = await install();
        // Being downloaded: not offered meanwhile.
        expect(await pending()).toEqual([]);
        await vi.advanceTimersByTimeAsync(4000);
        expect(jobs.get(first)?.state).toBe('failed');
        expect(links).toEqual([link, link]);
        expect(await pending()).toEqual([link.token]);

        const second = await install();
        await vi.advanceTimersByTimeAsync(9000);
        expect(jobs.get(second)?.state).toBe('done');
        expect(await pending()).toEqual([]);
        expect(links).toHaveLength(2);
    });

    it('finishes a job with notices', async () => {
        const { jobId } = mock.notice();
        await vi.advanceTimersByTimeAsync(4000);
        expect(jobs.get(jobId)?.state).toBe('done');
        expect(jobs.get(jobId)?.notices.length).toBeGreaterThan(0);
    });

    it('ignores an answer to another question or with a choice that was not offered', async () => {
        const { jobId } = mock.question();
        await vi.advanceTimersByTimeAsync(4000);
        const questionId = jobs.get(jobId)?.question?.id;
        expect(questionId).toBeDefined();
        await invoke('jobs.answer', { jobId, questionId: 'question-0', choice: 'keep' });
        expect(jobs.get(jobId)?.question).not.toBeNull();
        await invoke('jobs.answer', { jobId, questionId, choice: 'neither' });
        expect(jobs.get(jobId)?.question).not.toBeNull();
        await invoke('jobs.answer', { jobId, questionId, choice: 'keep' });
        expect(jobs.get(jobId)?.question).toBeNull();
        await vi.advanceTimersByTimeAsync(6000);
    });
});

describe('mock, like the app', () => {
    const list = async (gameId: string) => (await invoke('mods.list', { gameId })).value as { key: string; installedAt: string }[];

    it('says what each job works on, the finished sample jobs included', async () => {
        const seeded = (await invoke('jobs.list', undefined)).value as Job[];
        const samples = seeded.filter((j) => j.id === 'job-done-1' || j.id === 'job-failed-1');
        expect(samples).toHaveLength(2);
        for (const job of samples) expect(job.subject, job.title).toMatchObject({ kind: 'nexusFile', gameId: PALWORLD });

        const local = (await invoke('mods.installLocal', { gameId: PALWORLD, archivePath: 'C:\Downloads\CoolMod.zip', name: 'Cool Mod' })).value as { jobId: string };
        expect(jobs.get(local.jobId)?.subject).toEqual({ kind: 'mod', gameId: PALWORLD, modKey: 'local:cool-mod' });
        await vi.advanceTimersByTimeAsync(5000);
        // The key the job named is the key the mod is installed under.
        expect((await list(PALWORLD)).map((m) => m.key)).toContain('local:cool-mod');
    });

    it('applies a collection to the game it was planned for, once', async () => {
        const other = 'stellar-blade.steam.game';
        expect(((await invoke('settings.get', undefined)).value as { activeGameId: string }).activeGameId).not.toBe(other);
        const plan = (await slow('mods.planCollection', { gameId: other, source: { kind: 'json', json: '{}' } })).value as CollectionPlan;
        const applied = (await invoke('mods.applyPlan', { planId: plan.planId, removeUnlisted: false, skipBlocked: true })).value as { jobId: string };
        const job = jobs.get(applied.jobId);
        expect(job?.gameId).toBe(other);
        expect(job?.title).toBe('Apply collection: Friends Server Pack');
        // The files it installs or updates: not the ones it keeps, switches or cannot download.
        const work = plan.items.filter((i) => (i.action === 'install' || i.action === 'update') && i.blocked === null);
        expect(work.length).toBeGreaterThan(0);
        expect(plan.items.some((i) => i.blocked !== null)).toBe(true);
        expect(job?.subject).toEqual({ kind: 'modList', gameId: other, files: work.map((i) => i.nexus) });
        expect(await invoke('mods.applyPlan', { planId: plan.planId, removeUnlisted: false, skipBlocked: true })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
        await vi.advanceTimersByTimeAsync(12_000);
    });

    it('previews a loaded collection with its details, a loader line and on/off changes, and applying does what the preview said', async () => {
        const before = (await invoke('mods.list', { gameId: PALWORLD })).value as InstalledMod[];
        const plan = (await slow('mods.planCollection', { gameId: PALWORLD, source: { kind: 'file' } })).value as CollectionPlan;
        expect(plan.info).toMatchObject({ name: 'Friends Server Pack', author: 'PalFriend', version: '2.3' });
        expect(plan.info?.description).toContain('\n');
        // Palworld's UE4SS is another version than the collection's: said, and left as it is.
        expect(plan.loaders).toMatchObject([{ kind: 'ue4ss', version: 'v3.0.0', state: 'different' }]);
        const of = (key: string) => plan.items.find((i) => i.modKey === key);
        // Another file of the page than the one installed is an update (an earlier test may have installed this very file).
        const sameFile = before.find((m) => m.key === 'nexus:1313')?.nexus?.fileId === 13133;
        expect(of('nexus:1313')).toMatchObject({ action: sameFile ? 'keep' : 'update', switch: null });
        expect(of('nexus:1678')).toMatchObject({ action: 'keep', enabled: false, switch: 'off' });
        expect(of('nexus:1999')).toMatchObject({ action: 'install', blocked: expect.stringContaining('Premium') });
        expect(plan.canApply).toBe(false);
        // Every installed mod the collection does not list is switched off: the ones that are on say so.
        const unlisted = plan.items.filter((i) => i.action === 'unlisted');
        expect(unlisted.map((i) => i.modKey).sort()).toEqual(before.filter((m) => !['nexus:1313', 'nexus:1678', 'nexus:1777'].includes(m.key)).map((m) => m.key).sort());
        for (const item of unlisted) expect(item.switch).toBe(before.find((m) => m.key === item.modKey)?.enabled ? 'off' : null);

        // Blocked items stop a plain apply, as in the app.
        expect(await invoke('mods.applyPlan', { planId: plan.planId, removeUnlisted: false })).toMatchObject({ ok: false, error: { code: 'INVALID_ARGS' } });
        const { jobId } = (await invoke('mods.applyPlan', { planId: plan.planId, removeUnlisted: false, skipBlocked: true })).value as { jobId: string };
        await vi.advanceTimersByTimeAsync(12_000);
        expect(jobs.get(jobId)?.state).toBe('done');
        const after = (await invoke('mods.list', { gameId: PALWORLD })).value as InstalledMod[];
        expect(after.find((m) => m.key === 'nexus:1313')).toMatchObject({ nexus: { modId: 1313, fileId: 13133 }, enabled: true });
        expect(after.find((m) => m.key === 'nexus:1678')?.enabled).toBe(false);
        expect(after.some((m) => m.key === 'nexus:1999')).toBe(false);
        // Nothing was removed, and only the collection's mods that are switched on are on.
        expect(after.length).toBe(before.length);
        expect(after.filter((m) => m.enabled).map((m) => m.key).sort()).toEqual(['nexus:1313', 'nexus:1777']);
        // The applied collection is now one of the game's.
        const saved = (await invoke('mods.collections', { gameId: PALWORLD })).value as SavedCollection[];
        expect(saved.map((c) => c.info.name)).toContain('Friends Server Pack');
    });

    it('removes unlisted Nexus mods only when asked, never one without a Nexus page', async () => {
        const before = (await invoke('mods.list', { gameId: PALWORLD })).value as InstalledMod[];
        expect(before.some((m) => !m.nexus)).toBe(true);
        const plan = (await slow('mods.planCollection', { gameId: PALWORLD, source: { kind: 'file' } })).value as CollectionPlan;
        const { jobId } = (await invoke('mods.applyPlan', { planId: plan.planId, removeUnlisted: true, skipBlocked: true })).value as { jobId: string };
        await vi.advanceTimersByTimeAsync(12_000);
        expect(jobs.get(jobId)?.state).toBe('done');
        const after = (await invoke('mods.list', { gameId: PALWORLD })).value as InstalledMod[];
        expect(after.map((m) => m.key).sort()).toEqual(before.filter((m) => !m.nexus || ['nexus:1313', 'nexus:1678', 'nexus:1777'].includes(m.key)).map((m) => m.key).sort());
    });

    it('saves the mods as a collection, switches to it at once, and shares it without the local mods', async () => {
        const list = async () => (await invoke('mods.collections', { gameId: PALWORLD })).value as SavedCollection[];
        const all = (await invoke('mods.list', { gameId: PALWORLD })).value as InstalledMod[];
        // A collection is the mods that are switched on.
        const mods = all.filter((m) => m.enabled);
        const saved = (await invoke('mods.saveCollection', { gameId: PALWORLD, info: { name: '  Mine  ', description: 'Mine alone', author: 'me', version: '1.0' } })).value as SavedCollection[];
        const mine = saved.find((c) => c.info.name === 'Mine');
        expect(mine).toMatchObject({ info: { author: 'me', description: 'Mine alone' }, loaders: [{ kind: 'ue4ss' }], modCount: mods.length, localCount: mods.filter((m) => !m.nexus).length, shareCount: mods.filter((m) => m.nexus).length, active: true });

        // Change which mods are on: it is no longer the one in use, and switching to it puts them back, with no job.
        await invoke('mods.setAllEnabled', { gameId: PALWORLD, enabled: true });
        expect((await list()).find((c) => c.info.name === 'Mine')?.active).toBe(false);
        const running = [...jobs.values()].length;
        const outcome = (await slow('mods.switchCollection', { gameId: PALWORLD, name: 'mine' })).value as CollectionSwitchOutcome;
        expect(outcome).toMatchObject({ switched: { switchedOn: 0, switchedOff: all.length - mods.length, failed: [], missing: 0 } });
        expect([...jobs.values()].length).toBe(running);
        expect((await list()).find((c) => c.info.name === 'Mine')?.active).toBe(true);

        const file = JSON.parse(((await invoke('mods.exportCollection', { gameId: PALWORLD, name: 'Mine' })).value as { json: string }).json);
        expect(file).toMatchObject({ format: 'ue-mod-hub.collection', version: 1, gameKey: 'palworld', info: { name: 'Mine', author: 'me' } });
        expect(file.mods).toHaveLength(mods.filter((m) => m.nexus).length);
        expect(file.mods.every((m: { enabled?: unknown; modId?: unknown }) => typeof m.enabled === 'boolean' && typeof m.modId === 'number')).toBe(true);
        expect((await slow('mods.saveCollectionToFile', { gameId: PALWORLD, name: 'Mine' })).value).toBe(true);

        // What it wrote is what it reads: pasted back, it plans as the same collection with nothing to install.
        const pasted = (await slow('mods.planCollection', { gameId: PALWORLD, source: { kind: 'json', json: JSON.stringify(file) } })).value as CollectionPlan;
        expect(pasted.title).toBe('Mine');
        expect(pasted.items.some((i) => i.action === 'install' || i.action === 'update')).toBe(false);

        expect(((await invoke('mods.deleteCollection', { gameId: PALWORLD, name: 'MINE' })).value as SavedCollection[]).some((c) => c.info.name === 'Mine')).toBe(false);
        expect(await slow('mods.switchCollection', { gameId: PALWORLD, name: 'Mine' })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    });

    it('gives the preview for a saved collection with a mod that is not installed, and applying installs it', async () => {
        const seeded = ((await invoke('mods.collections', { gameId: PALWORLD })).value as SavedCollection[]).map((c) => c.info.name);
        expect(seeded).toEqual(expect.arrayContaining(['Co-op Night', 'Everyday']));
        const before = (await invoke('mods.list', { gameId: PALWORLD })).value as InstalledMod[];
        const outcome = (await slow('mods.switchCollection', { gameId: PALWORLD, name: 'Co-op Night' })).value as CollectionSwitchOutcome;
        if (!('plan' in outcome)) throw new Error('switched without a preview');
        expect(outcome.plan.items.filter((i) => i.action === 'install').map((i) => i.modKey)).toContain('nexus:2024');
        // Nothing changed yet.
        expect((await invoke('mods.list', { gameId: PALWORLD })).value).toEqual(before);
        const { jobId } = (await invoke('mods.applyPlan', { planId: outcome.plan.planId, removeUnlisted: false })).value as { jobId: string };
        await vi.advanceTimersByTimeAsync(12_000);
        expect(jobs.get(jobId)?.state).toBe('done');
        const after = (await invoke('mods.list', { gameId: PALWORLD })).value as InstalledMod[];
        expect(after.find((m) => m.key === 'nexus:2024')?.enabled).toBe(true);
        // Now it is the one in use, and one of the game's own collections is not saved a second time.
        const saved = (await invoke('mods.collections', { gameId: PALWORLD })).value as SavedCollection[];
        expect(saved.find((c) => c.info.name === 'Co-op Night')?.active).toBe(true);
        expect(saved.filter((c) => c.info.name.startsWith('Co-op Night'))).toHaveLength(1);
    });

    it('installs a missing mod loader as part of applying a collection', async () => {
        const games = (await invoke('games.list', undefined)).value as { id: string; modloaders: { kind: string; state: string; needsNexusLink: boolean }[] }[];
        const target = games.find((g) => g.modloaders.some((m) => m.kind === 'ue4ss' && m.state === 'notInstalled' && !m.needsNexusLink));
        if (!target) throw new Error('no mock game that can install UE4SS');
        const plan = (await slow('mods.planCollection', { gameId: target.id, source: { kind: 'file' } })).value as CollectionPlan;
        expect(plan.loaders).toMatchObject([{ kind: 'ue4ss', state: 'install', installedVersion: null }]);
        const { jobId } = (await invoke('mods.applyPlan', { planId: plan.planId, removeUnlisted: false, skipBlocked: true })).value as { jobId: string };
        await vi.advanceTimersByTimeAsync(12_000);
        expect(jobs.get(jobId)?.state).toBe('done');
        const now = ((await invoke('games.list', undefined)).value as typeof games).find((g) => g.id === target.id);
        expect(now?.modloaders.find((m) => m.kind === 'ue4ss')?.state).toBe('installed');
    });

    it('a repair installs the mod again, so the next file check finds it whole', async () => {
        const verify = async () => {
            const call = (api.invoke as unknown as (command: string, args: unknown) => Promise<{ value?: unknown }>)('mods.verify', { gameId: PALWORLD });
            await vi.advanceTimersByTimeAsync(1500);
            return ((await call).value as { modKey: string; ok: boolean }[]).filter((r) => !r.ok).map((r) => r.modKey);
        };
        const broken = await verify();
        expect(broken).toHaveLength(1);
        const modKey = broken[0] as string;
        const before = (await list(PALWORLD)).find((m) => m.key === modKey)?.installedAt;
        modsChanged.length = 0;

        const { jobId } = (await invoke('mods.repair', { gameId: PALWORLD, modKey })).value as { jobId: string };
        await vi.advanceTimersByTimeAsync(4000);
        expect(jobs.get(jobId)?.state).toBe('done');
        expect(modsChanged).toContain(PALWORLD);
        expect((await list(PALWORLD)).find((m) => m.key === modKey)?.installedAt).not.toBe(before);
        expect(await verify()).toEqual([]);
    });

    it('a newer link for the same file replaces the older one', async () => {
        mock.nxm();
        mock.nxm();
        const [older, newer] = links.slice(-2) as [NxmRequest, NxmRequest];
        expect(older.token).not.toBe(newer.token);
        const pending = ((await invoke('nxm.pending', undefined)).value as NxmRequest[]).map((r) => r.token);
        expect(pending).toContain(newer.token);
        expect(pending).not.toContain(older.token);
    });

    it('cancelling a download from a link puts the link away for good', async () => {
        mock.nxm();
        const link = links[links.length - 1] as NxmRequest;
        const { jobId } = (await invoke('mods.installNexus', { gameId: link.gameId, modId: link.modId, fileId: link.fileId, nxmToken: link.token })).value as { jobId: string };
        expect(mock.state.busyNxm.has(link.token)).toBe(true);
        await invoke('jobs.cancel', { jobId });
        expect(jobs.get(jobId)?.state).toBe('cancelled');
        expect(mock.state.busyNxm.has(link.token)).toBe(false);
        expect(mock.state.pendingNxm.map((r) => r.token)).not.toContain(link.token);
        // Not announced again either: the user stopped it.
        expect(links[links.length - 1]).toEqual(link);
        expect(links.filter((r) => r.token === link.token)).toHaveLength(1);
    });
});
