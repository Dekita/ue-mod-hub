/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/service.test.ts
* 
* Tests for the mods service covering install, enable, Nexus and local archive installs, verification
* and legacy config.
* 
*/
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@shared/errors';
import { buildZip } from '../archive/testing/zip-writer';
import type { ZipEntrySpec } from '../archive/testing/zip-writer';
import { MANIFEST_FILE } from '../game-files/app-files';
import { MAX_ARCHIVE_BYTES } from '../games/catalog/user-configs';
import { createFullModsService } from './service';
import type { FullModsService } from './service';
import { GAME_ID, createFakeEnv, nexusFile, placeFile } from './testing/fake-env';
import type { FakeEnv } from './testing/fake-env';

let env: FakeEnv;
let mods: FullModsService;

beforeEach(async () => {
    env = await createFakeEnv();
    mods = createFullModsService(env.core);
});
afterEach(async () => {
    await env.cleanup();
});

const game = (rel: string): string => join(env.gameRoot, ...rel.split('/'));
const read = (rel: string): string => readFileSync(game(rel), 'utf8');

async function writeArchive(name: string, entries: ZipEntrySpec[]): Promise<string> {
    const path = join(env.dir, 'downloads', name);
    await placeFile(path, buildZip(entries));
    return path;
}

async function installLocal(name: string, entries: ZipEntrySpec[], options: { modName?: string; target?: 'auto' | 'movies' } = {}): Promise<void> {
    const archivePath = await writeArchive(name, entries);
    const ref = await mods.installLocal({ gameId: GAME_ID, archivePath, name: options.modName, target: options.target });
    await env.waitJob(ref.jobId);
}

function addNexusFile(modId: number, fileId: number, entries: ZipEntrySpec[], overrides: Parameters<typeof nexusFile>[1] = {}): void {
    const list = env.nexusFiles.get(modId) ?? [];
    list.push({ file: nexusFile(fileId, { fileName: `Mod${modId}-${modId}-${fileId}.zip`, ...overrides }), archive: buildZip(entries) });
    env.nexusFiles.set(modId, list);
}

/** Waits for the job to ask (Job.question), answers with `choice` and returns the question. */
async function answerWhenAsked(jobId: string, choice: string) {
    for (let i = 0; i < 400; i++) {
        const job = env.core.jobs.list().find((j) => j.id === jobId);
        if (job?.question) {
            env.core.jobs.answer(jobId, job.question.id, choice);
            return job.question;
        }
        if (job?.finishedAt) throw new Error(`the job finished without asking: ${job.error?.message ?? job.state}`);
        await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('the job never asked');
}

async function installNexus(modId: number, fileId: number, nxmToken?: string): Promise<void> {
    const ref = await mods.installNexus({ gameId: GAME_ID, modId, fileId, nxmToken });
    await env.waitJob(ref.jobId);
}

const manifestJson = (): { mods: { key: string; enabled: boolean; nexus: { fileId: number } | null; files: { path: string }[] }[] } =>
    JSON.parse(readFileSync(join(env.gameRoot, MANIFEST_FILE), 'utf8'));

const filesOf = (key: string): string[] => manifestJson().mods.find((m) => m.key === key)?.files.map((f) => f.path) ?? [];

describe('install / uninstall', () => {
    it('installs a local pak mod, records it and cleans up staging', async () => {
        await installLocal('Cool.zip', [{ name: 'Cool-1.0/Cool_P.pak', data: 'pak' }, { name: 'Cool-1.0/readme.txt', data: 'hi' }], { modName: 'Cool Mod' });
        expect(read('Pal/Content/Paks/~mods/Cool_P.pak')).toBe('pak');
        const [mod] = await mods.list(GAME_ID);
        expect(mod).toMatchObject({ key: 'local:cool-mod', name: 'Cool Mod', enabled: true, target: 'pakMods', archiveAvailable: true, fileCount: 1 });
        expect(mod?.files).toEqual(['Pal/Content/Paks/~mods/Cool_P.pak']);
        expect(readdirSync(env.tempDir)).toEqual([]);
        expect(env.events).toContainEqual({ event: 'mods.changed', payload: { gameId: GAME_ID } });
        expect(await mods.counts(GAME_ID)).toEqual({ installed: 1, enabled: 1 });
    });

    it('uninstalls, tolerating files the user already deleted, and prunes empty folders', async () => {
        await installLocal('Lua.zip', [
            { name: 'MyLua/Scripts/main.lua', data: 'print(1)' },
            { name: 'MyLua/Scripts/lib/util.lua', data: 'x' },
            { name: 'MyLua/enabled.txt', data: '' },
        ]);
        expect(read('Pal/Binaries/Win64/Mods/MyLua/Scripts/main.lua')).toBe('print(1)');
        await rm(game('Pal/Binaries/Win64/Mods/MyLua/Scripts/lib/util.lua'));
        await mods.uninstall(GAME_ID, 'local:lua');
        expect(existsSync(game('Pal/Binaries/Win64/Mods/MyLua'))).toBe(false);
        expect(existsSync(game('Pal/Binaries/Win64'))).toBe(true);
        expect(await mods.list(GAME_ID)).toEqual([]);
    });

    it('backs up an overwritten original and restores it on uninstall', async () => {
        await placeFile(game('Pal/Content/Movies/Intro.bk2'), 'ORIGINAL');
        await installLocal('Movie.zip', [{ name: 'Intro.bk2', data: 'MODDED' }]);
        expect(read('Pal/Content/Movies/Intro.bk2')).toBe('MODDED');
        await mods.uninstall(GAME_ID, 'local:movie');
        expect(read('Pal/Content/Movies/Intro.bk2')).toBe('ORIGINAL');
        expect(existsSync(game('uemodhub-backups'))).toBe(false);
    });

    it('keeps a file that changed since install and does not restore the stale original over it', async () => {
        await placeFile(game('Pal/Content/Movies/Intro.bk2'), 'ORIGINAL');
        await installLocal('Movie.zip', [{ name: 'Intro.bk2', data: 'MODDED' }, { name: 'Outro.bk2', data: 'MODDED' }]);
        // A game update rewrote the movie after the mod was installed.
        await writeFile(game('Pal/Content/Movies/Intro.bk2'), 'GAME UPDATE');
        await mods.uninstall(GAME_ID, 'local:movie');
        expect(read('Pal/Content/Movies/Intro.bk2')).toBe('GAME UPDATE');
        expect(existsSync(game('Pal/Content/Movies/Outro.bk2'))).toBe(false);
        // The pre-mod original is not lost: it stays in the backup folder.
        const backups = readdirSync(game('uemodhub-backups/local-movie/Pal/Content/Movies'));
        expect(backups).toEqual(['Intro.bk2']);
        expect(await mods.list(GAME_ID)).toEqual([]);
    });

    it('keeps a same-size file whose contents changed when disabling', async () => {
        await installLocal('Cfg.zip', [{ name: 'MyLua/Scripts/main.lua', data: 'print(1)' }, { name: 'MyLua/config.lua', data: 'a = 1' }]);
        await writeFile(game('Pal/Binaries/Win64/Mods/MyLua/config.lua'), 'a = 2');
        await mods.setEnabled(GAME_ID, 'local:cfg', false);
        expect(read('Pal/Binaries/Win64/Mods/MyLua/config.lua')).toBe('a = 2');
        expect(existsSync(game('Pal/Binaries/Win64/Mods/MyLua/Scripts/main.lua'))).toBe(false);
    });

    it('installs fine when there is nothing to back up', async () => {
        await installLocal('Movie.zip', [{ name: 'Movies/New.bk2', data: 'MODDED' }]);
        expect(read('Pal/Content/Movies/New.bk2')).toBe('MODDED');
        await mods.uninstall(GAME_ID, 'local:movie');
        expect(existsSync(game('Pal/Content/Movies/New.bk2'))).toBe(false);
    });

    it('rolls back everything when a file cannot be placed mid-install', async () => {
        await placeFile(game('Pal/Content/Paks/~mods/a.pak'), 'ORIGINAL-A');
        // A folder where the second file should go makes placement fail after the first file moved.
        await mkdir(game('Pal/Content/Paks/~mods/b.pak'), { recursive: true });
        const archivePath = await writeArchive('Bad.zip', [
            { name: 'a.pak', data: 'NEW-A' },
            { name: 'b.pak', data: 'NEW-B' },
        ]);
        const ref = await mods.installLocal({ gameId: GAME_ID, archivePath });
        await expect(env.waitJob(ref.jobId)).rejects.toMatchObject({ code: 'FILE_CONFLICT' });
        expect(read('Pal/Content/Paks/~mods/a.pak')).toBe('ORIGINAL-A');
        expect(existsSync(game('uemodhub-backups'))).toBe(false);
        expect(existsSync(join(env.gameRoot, MANIFEST_FILE))).toBe(false);
        expect(readdirSync(env.tempDir)).toEqual([]);
    });

    it('asks before replacing a file another mod installed: skipping keeps theirs and says so', async () => {
        await installLocal('A.zip', [{ name: 'shared.pak', data: 'A' }], { modName: 'Mod A' });
        const archivePath = await writeArchive('B.zip', [{ name: 'other.pak', data: 'B' }, { name: 'shared.pak', data: 'B' }]);
        const ref = await mods.installLocal({ gameId: GAME_ID, archivePath, name: 'Mod B' });
        const question = await answerWhenAsked(ref.jobId, 'skip');
        expect(question).toMatchObject({ defaultChoice: 'skip', body: expect.stringContaining('Mod A') });
        await env.waitJob(ref.jobId);
        expect(read('Pal/Content/Paks/~mods/shared.pak')).toBe('A');
        expect(read('Pal/Content/Paks/~mods/other.pak')).toBe('B');
        expect(env.core.jobs.list().find((j) => j.id === ref.jobId)?.notices[0]).toContain('kept theirs');
    });

    it('installs over another mod\'s file when asked to, and gives it back on uninstall', async () => {
        await installLocal('A.zip', [{ name: 'shared.pak', data: 'A' }], { modName: 'Mod A' });
        const archivePath = await writeArchive('B.zip', [{ name: 'shared.pak', data: 'B' }]);
        const ref = await mods.installLocal({ gameId: GAME_ID, archivePath, name: 'Mod B' });
        await answerWhenAsked(ref.jobId, 'overwrite');
        await env.waitJob(ref.jobId);
        expect(read('Pal/Content/Paks/~mods/shared.pak')).toBe('B');
        expect(manifestJson().mods.find((m) => m.key === 'local:mod-a')?.files).toEqual([]);
        await mods.uninstall(GAME_ID, 'local:mod-b');
        expect(read('Pal/Content/Paks/~mods/shared.pak')).toBe('A');
        // The file is Mod A's again, so uninstalling Mod A removes it.
        expect(filesOf('local:mod-a')).toEqual(['Pal/Content/Paks/~mods/shared.pak']);
        await mods.uninstall(GAME_ID, 'local:mod-a');
        expect(existsSync(game('Pal/Content/Paks/~mods/shared.pak'))).toBe(false);
    });

    it('leaves the other mod its files when an install over them fails or is cancelled', async () => {
        await installLocal('A.zip', [{ name: 'a.pak', data: 'A' }], { modName: 'Mod A' });
        // A folder where the second file should go makes placement fail after Mod A's file was replaced.
        await mkdir(game('Pal/Content/Paks/~mods/b.pak'), { recursive: true });
        const archivePath = await writeArchive('B.zip', [{ name: 'a.pak', data: 'B' }, { name: 'b.pak', data: 'B' }]);
        const ref = await mods.installLocal({ gameId: GAME_ID, archivePath, name: 'Mod B' });
        await answerWhenAsked(ref.jobId, 'overwrite');
        await expect(env.waitJob(ref.jobId)).rejects.toMatchObject({ code: 'FILE_CONFLICT' });
        expect(read('Pal/Content/Paks/~mods/a.pak')).toBe('A');
        expect(filesOf('local:mod-a')).toEqual(['Pal/Content/Paks/~mods/a.pak']);
        expect(manifestJson().mods.map((m) => m.key)).toEqual(['local:mod-a']);
        // nothing claimed it replaced files
        expect(env.core.jobs.list().find((j) => j.id === ref.jobId)?.notices).toEqual([]);
        expect(existsSync(game('uemodhub-backups'))).toBe(false);
    });

    it('hands a taken-over file back while the overwriting mod is off, and takes it again when it is turned on', async () => {
        const shared = 'Pal/Content/Paks/~mods/shared.pak';
        await installLocal('A.zip', [{ name: 'shared.pak', data: 'A' }, { name: 'only-a.pak', data: 'A' }], { modName: 'Mod A' });
        const archivePath = await writeArchive('B.zip', [{ name: 'shared.pak', data: 'B' }]);
        const ref = await mods.installLocal({ gameId: GAME_ID, archivePath, name: 'Mod B' });
        await answerWhenAsked(ref.jobId, 'overwrite');
        await env.waitJob(ref.jobId);
        expect(filesOf('local:mod-a')).toEqual(['Pal/Content/Paks/~mods/only-a.pak']);

        await mods.setEnabled(GAME_ID, 'local:mod-b', false);
        expect(read(shared)).toBe('A');
        expect(filesOf('local:mod-a').sort()).toEqual(['Pal/Content/Paks/~mods/only-a.pak', shared]);

        await mods.setEnabled(GAME_ID, 'local:mod-b', true);
        expect(read(shared)).toBe('B');
        expect(filesOf('local:mod-a')).toEqual(['Pal/Content/Paks/~mods/only-a.pak']);

        // An update of the overwriting mod keeps the note of whose file it covers.
        const update = await mods.installLocal({ gameId: GAME_ID, archivePath: await writeArchive('B2.zip', [{ name: 'shared.pak', data: 'B2' }]), name: 'Mod B', overwriteManaged: true });
        await env.waitJob(update.jobId);
        expect(read(shared)).toBe('B2');
        await mods.uninstall(GAME_ID, 'local:mod-b');
        expect(read(shared)).toBe('A');
        expect(filesOf('local:mod-a').sort()).toEqual(['Pal/Content/Paks/~mods/only-a.pak', shared]);
        expect((await mods.verify(GAME_ID, 'local:mod-a'))[0]?.ok).toBe(true);
    });

    it('does not take files from a mod that is switched off', async () => {
        const shared = 'Pal/Content/Paks/~mods/shared.pak';
        await installLocal('A.zip', [{ name: 'shared.pak', data: 'A' }], { modName: 'Mod A' });
        await mods.setEnabled(GAME_ID, 'local:mod-a', false);
        await env.waitJob((await mods.installLocal({ gameId: GAME_ID, archivePath: await writeArchive('B.zip', [{ name: 'shared.pak', data: 'B' }]), name: 'Mod B', overwriteManaged: true })).jobId);
        expect(read(shared)).toBe('B');
        // Mod A is parked with its file: its record still lists it.
        expect(filesOf('local:mod-a')).toEqual([shared]);
        await mods.uninstall(GAME_ID, 'local:mod-b');
        await mods.setEnabled(GAME_ID, 'local:mod-a', true);
        expect(read(shared)).toBe('A');
    });

    const installOver = async (archive: string, entries: ZipEntrySpec[], modName: string): Promise<void> => {
        await env.waitJob((await mods.installLocal({ gameId: GAME_ID, archivePath: await writeArchive(archive, entries), name: modName, overwriteManaged: true })).jobId);
    };

    it('does not bring back the file of an uninstalled mod when the mod installed over it is removed', async () => {
        const shared = 'Pal/Content/Paks/~mods/shared.pak';
        await installLocal('B.zip', [{ name: 'shared.pak', data: 'B' }, { name: 'only-b.pak', data: 'b' }], { modName: 'Mod B' });
        await installOver('A.zip', [{ name: 'shared.pak', data: 'A' }], 'Mod A');
        expect(read(shared)).toBe('A');
        await mods.uninstall(GAME_ID, 'local:mod-b');
        expect(read(shared)).toBe('A');
        await mods.uninstall(GAME_ID, 'local:mod-a');
        // Mod B is gone: its copy must not come back as a file nobody tracks.
        expect(existsSync(game(shared))).toBe(false);
        expect(manifestJson().mods).toEqual([]);
        expect(existsSync(game('uemodhub-backups'))).toBe(false);
    });

    it('still gives the game its own file back after both mods that replaced it are uninstalled, in either order', async () => {
        const intro = 'Pal/Content/Movies/Intro.bk2';
        for (const first of ['local:mod-b', 'local:mod-a']) {
            await placeFile(game(intro), 'ORIGINAL');
            await installLocal('B.zip', [{ name: 'Intro.bk2', data: 'B' }], { modName: 'Mod B' });
            await installOver('A.zip', [{ name: 'Intro.bk2', data: 'A' }], 'Mod A');
            expect(read(intro)).toBe('A');
            await mods.uninstall(GAME_ID, first);
            await mods.uninstall(GAME_ID, first === 'local:mod-b' ? 'local:mod-a' : 'local:mod-b');
            expect(read(intro)).toBe('ORIGINAL');
            expect(manifestJson().mods).toEqual([]);
            expect(existsSync(game('uemodhub-backups'))).toBe(false);
        }
    });

    it('gives a file back to a switched-off mod in its park folder, not into the game', async () => {
        const shared = 'Pal/Content/Paks/~mods/shared.pak';
        await installLocal('B.zip', [{ name: 'shared.pak', data: 'B' }, { name: 'only-b.pak', data: 'b' }], { modName: 'Mod B' });
        await installOver('A.zip', [{ name: 'shared.pak', data: 'A' }], 'Mod A');
        await mods.setEnabled(GAME_ID, 'local:mod-b', false);
        await mods.uninstall(GAME_ID, 'local:mod-a');
        expect(existsSync(game(shared))).toBe(false);
        // It is Mod B's again, and comes back with it.
        await mods.setEnabled(GAME_ID, 'local:mod-b', true);
        expect(read(shared)).toBe('B');
        expect(filesOf('local:mod-b').sort()).toEqual(['Pal/Content/Paks/~mods/only-b.pak', shared]);
        expect((await mods.verify(GAME_ID, 'local:mod-b'))[0]?.ok).toBe(true);
        await mods.uninstall(GAME_ID, 'local:mod-b');
        expect(existsSync(game(shared))).toBe(false);
    });

    it('asks before a mod that bundles its own UE4SS replaces the installed one, offering to keep it first', async () => {
        await placeFile(game('Pal/Binaries/Win64/dwmapi.dll'), 'installed ue4ss');
        const archivePath = await writeArchive('Bundled.zip', [
            { name: 'Pal/Binaries/Win64/dwmapi.dll', data: 'bundled ue4ss' },
            { name: 'Pal/Binaries/Win64/Mods/Cool/Scripts/main.lua', data: 'lua' },
        ]);
        const ref = await mods.installLocal({ gameId: GAME_ID, archivePath, name: 'Cool' });
        const question = await answerWhenAsked(ref.jobId, 'skip');
        expect(question).toMatchObject({ defaultChoice: 'skip', body: expect.stringContaining('UE4SS') });
        await env.waitJob(ref.jobId);
        expect(read('Pal/Binaries/Win64/dwmapi.dll')).toBe('installed ue4ss');
        expect(read('Pal/Binaries/Win64/Mods/Cool/Scripts/main.lua')).toBe('lua');
    });

    it('does not ask again when the install dialog already chose', async () => {
        await installLocal('A.zip', [{ name: 'shared.pak', data: 'A' }], { modName: 'Mod A' });
        const archivePath = await writeArchive('B.zip', [{ name: 'other.pak', data: 'B' }, { name: 'shared.pak', data: 'B' }]);
        await env.waitJob((await mods.installLocal({ gameId: GAME_ID, archivePath, name: 'Mod B', overwriteManaged: false })).jobId);
        expect(read('Pal/Content/Paks/~mods/shared.pak')).toBe('A');
        expect(read('Pal/Content/Paks/~mods/other.pak')).toBe('B');
    });

    /** Waits for the job's question without answering it. */
    async function questionOf(jobId: string) {
        for (let i = 0; i < 400; i++) {
            const job = env.core.jobs.list().find((j) => j.id === jobId);
            if (job?.question) return job.question;
            if (job?.finishedAt) throw new Error(`the job finished without asking: ${job.error?.message ?? job.state}`);
            await new Promise((resolve) => setTimeout(resolve, 10));
        }
        throw new Error('the job never asked');
    }

    it('does not hold the game while its question waits, and uses the answer only for the files it was about', async () => {
        const shared = 'Pal/Content/Paks/~mods/shared.pak';
        await installLocal('A.zip', [{ name: 'shared.pak', data: 'A' }], { modName: 'Mod A' });
        const ref = await mods.installLocal({ gameId: GAME_ID, archivePath: await writeArchive('B.zip', [{ name: 'other.pak', data: 'B' }, { name: 'shared.pak', data: 'B' }]), name: 'Mod B' });
        const first = await questionOf(ref.jobId);
        expect(first.details).toEqual([`${shared}  (Mod A)`]);
        // The dialog is open: other work on the game goes ahead (it would wait for the install otherwise).
        await installLocal('C.zip', [{ name: 'other.pak', data: 'C' }], { modName: 'Mod C' });
        expect(read('Pal/Content/Paks/~mods/other.pak')).toBe('C');
        // The answer was about Mod A's file only: with Mod C's now in the way too, the user is asked again.
        env.core.jobs.answer(ref.jobId, first.id, 'overwrite');
        const second = await answerWhenAsked(ref.jobId, 'skip');
        expect(second.id).not.toBe(first.id);
        expect(second.details.sort()).toEqual(['Pal/Content/Paks/~mods/other.pak  (Mod C)', `${shared}  (Mod A)`]);
        await expect(env.waitJob(ref.jobId)).rejects.toMatchObject({ code: 'FILE_CONFLICT' });
        expect(read(shared)).toBe('A');
        expect(read('Pal/Content/Paks/~mods/other.pak')).toBe('C');
        expect(readdirSync(env.tempDir).filter((name) => name.startsWith('stage-'))).toEqual([]);
    });

    it('installs with a waiting answer when what it was about is unchanged, and without one when nothing is in the way any more', async () => {
        const shared = 'Pal/Content/Paks/~mods/shared.pak';
        await installLocal('A.zip', [{ name: 'shared.pak', data: 'A' }], { modName: 'Mod A' });
        const ref = await mods.installLocal({ gameId: GAME_ID, archivePath: await writeArchive('B.zip', [{ name: 'shared.pak', data: 'B' }]), name: 'Mod B' });
        await answerWhenAsked(ref.jobId, 'overwrite');
        await env.waitJob(ref.jobId);
        expect(read(shared)).toBe('B');
        await mods.uninstall(GAME_ID, 'local:mod-b');
        expect(read(shared)).toBe('A');

        const again = await mods.installLocal({ gameId: GAME_ID, archivePath: await writeArchive('B2.zip', [{ name: 'shared.pak', data: 'B2' }]), name: 'Mod B' });
        const question = await questionOf(again.jobId);
        // Mod A is turned off while the dialog is open: its file is no longer in the game.
        await mods.setEnabled(GAME_ID, 'local:mod-a', false);
        env.core.jobs.answer(again.jobId, question.id, 'skip');
        await env.waitJob(again.jobId);
        expect(read(shared)).toBe('B2');
        expect(env.core.jobs.list().find((j) => j.id === again.jobId)?.notices).toEqual([]);
    });

    it('cancels from the question without changing anything', async () => {
        await installLocal('A.zip', [{ name: 'shared.pak', data: 'A' }], { modName: 'Mod A' });
        const ref = await mods.installLocal({ gameId: GAME_ID, archivePath: await writeArchive('B.zip', [{ name: 'shared.pak', data: 'B' }]), name: 'Mod B' });
        await answerWhenAsked(ref.jobId, 'cancel');
        await expect(env.waitJob(ref.jobId)).rejects.toMatchObject({ code: 'CANCELLED' });
        expect(read('Pal/Content/Paks/~mods/shared.pak')).toBe('A');
        expect(manifestJson().mods.map((m) => m.key)).toEqual(['local:mod-a']);
        expect(readdirSync(env.tempDir).filter((name) => name.startsWith('stage-'))).toEqual([]);

        // Also when what the question was about is gone by the time it is answered.
        const again = await mods.installLocal({ gameId: GAME_ID, archivePath: await writeArchive('B2.zip', [{ name: 'shared.pak', data: 'B2' }]), name: 'Mod B' });
        const question = await questionOf(again.jobId);
        await mods.uninstall(GAME_ID, 'local:mod-a');
        env.core.jobs.answer(again.jobId, question.id, 'cancel');
        await expect(env.waitJob(again.jobId)).rejects.toMatchObject({ code: 'CANCELLED' });
        expect(existsSync(game('Pal/Content/Paks/~mods/shared.pak'))).toBe(false);
    });

    it('turning a mod on trusts the recorded hash of a parked file whose size is unchanged', async () => {
        const pak = 'Pal/Content/Paks/~mods/a.pak';
        const parked = game(`uemodhub-backups/disabled/local-mod-a/${pak}`);
        await installLocal('A.zip', [{ name: 'a.pak', data: 'AAAA' }], { modName: 'Mod A' });
        const recorded = manifestJson().mods[0]?.files[0];

        await mods.setEnabled(GAME_ID, 'local:mod-a', false);
        expect(readFileSync(parked, 'utf8')).toBe('AAAA');
        await mods.setEnabled(GAME_ID, 'local:mod-a', true);
        expect(manifestJson().mods[0]?.files[0]).toEqual(recorded);
        expect((await mods.verify(GAME_ID, 'local:mod-a'))[0]?.ok).toBe(true);

        // Edited in the app's folder, same size: it counts as changed since install, as an edit in the game would.
        await mods.setEnabled(GAME_ID, 'local:mod-a', false);
        await writeFile(parked, 'BBBB');
        await mods.setEnabled(GAME_ID, 'local:mod-a', true);
        expect(read(pak)).toBe('BBBB');
        expect(manifestJson().mods[0]?.files[0]).toEqual(recorded);
        expect((await mods.verify(GAME_ID, 'local:mod-a'))[0]?.ok).toBe(false);
    });

    it('rejects unsafe archives without writing outside the staging folder', async () => {
        const archivePath = await writeArchive('Evil.zip', [{ name: 'ok.pak', data: 'x' }, { name: '../../../evil.txt', data: 'bad' }]);
        const ref = await mods.installLocal({ gameId: GAME_ID, archivePath });
        await expect(env.waitJob(ref.jobId)).rejects.toMatchObject({ code: 'ARCHIVE_UNSAFE' });
        expect(existsSync(join(env.dir, 'evil.txt'))).toBe(false);
        expect(existsSync(join(env.tempDir, '..', 'evil.txt'))).toBe(false);
        expect(existsSync(game('Pal/Content/Paks/~mods/ok.pak'))).toBe(false);
    });

    it('reports an archive with nothing installable', async () => {
        const archivePath = await writeArchive('Docs.zip', [{ name: 'readme.txt', data: 'x' }]);
        const ref = await mods.installLocal({ gameId: GAME_ID, archivePath });
        await expect(env.waitJob(ref.jobId)).rejects.toMatchObject({ code: 'ARCHIVE_INVALID' });
    });
});

describe('enable / disable', () => {
    it('disables (keeping the record) and re-enables from the cached archive', async () => {
        await installLocal('A.zip', [{ name: 'a.pak', data: 'A' }]);
        await mods.setEnabled(GAME_ID, 'local:a', false);
        expect(existsSync(game('Pal/Content/Paks/~mods/a.pak'))).toBe(false);
        expect((await mods.list(GAME_ID))[0]).toMatchObject({ enabled: false });
        await mods.setEnabled(GAME_ID, 'local:a', true);
        expect(read('Pal/Content/Paks/~mods/a.pak')).toBe('A');
    });

    it('records the game build a mod was installed on and keeps it when re-enabled', async () => {
        env.game.buildId = '100';
        try {
            await installLocal('A.zip', [{ name: 'a.pak', data: 'A' }]);
            expect((await mods.list(GAME_ID))[0]?.gameBuild).toBe('100');
            env.game.buildId = '200';
            await mods.setEnabled(GAME_ID, 'local:a', false);
            await mods.setEnabled(GAME_ID, 'local:a', true);
            expect((await mods.list(GAME_ID))[0]?.gameBuild).toBe('100');
            // A different archive (an update) is installed on the current build.
            await installLocal('A.zip', [{ name: 'a.pak', data: 'A2' }]);
            expect((await mods.list(GAME_ID)).find((m) => m.key === 'local:a')?.gameBuild).toBe('200');
        } finally {
            env.game.buildId = null;
        }
    });

    it('keeps a disabled mod parked, so it turns back on without its archive', async () => {
        await installLocal('A.zip', [{ name: 'a.pak', data: 'A' }]);
        await mods.setEnabled(GAME_ID, 'local:a', false);
        expect(existsSync(game('Pal/Content/Paks/~mods/a.pak'))).toBe(false);
        expect(read('uemodhub-backups/disabled/local-a/Pal/Content/Paks/~mods/a.pak')).toBe('A');
        const [cached] = await mods.cacheList();
        await mods.cacheDelete(cached?.id ?? '');
        expect((await mods.list(GAME_ID))[0]).toMatchObject({ archiveAvailable: false, parked: true, enabled: false });
        await mods.setEnabled(GAME_ID, 'local:a', true);
        expect(read('Pal/Content/Paks/~mods/a.pak')).toBe('A');
        expect(existsSync(game('uemodhub-backups'))).toBe(false);
        expect((await mods.verify(GAME_ID, 'local:a'))[0]?.ok).toBe(true);
    });

    it('fails with ARCHIVE_MISSING when the cached archive and the parked files are gone', async () => {
        await installLocal('A.zip', [{ name: 'a.pak', data: 'A' }]);
        await mods.setEnabled(GAME_ID, 'local:a', false);
        const [cached] = await mods.cacheList();
        expect(cached?.inUseBy).toEqual(['local:a']);
        await mods.cacheDelete(cached?.id ?? '');
        rmSync(game('uemodhub-backups'), { recursive: true, force: true });
        expect((await mods.list(GAME_ID))[0]).toMatchObject({ archiveAvailable: false, parked: false });
        await expect(mods.setEnabled(GAME_ID, 'local:a', true)).rejects.toMatchObject({ code: 'ARCHIVE_MISSING' });
    });

    it('removes the parked files when a disabled mod is uninstalled or installed again', async () => {
        await installLocal('A.zip', [{ name: 'a.pak', data: 'A' }]);
        await mods.setEnabled(GAME_ID, 'local:a', false);
        await installLocal('A.zip', [{ name: 'a.pak', data: 'A2' }]);
        expect(read('Pal/Content/Paks/~mods/a.pak')).toBe('A2');
        expect(existsSync(game('uemodhub-backups'))).toBe(false);
        await mods.setEnabled(GAME_ID, 'local:a', false);
        await mods.uninstall(GAME_ID, 'local:a');
        expect(existsSync(game('uemodhub-backups'))).toBe(false);
        expect(await mods.list(GAME_ID)).toEqual([]);
    });

    it('disableAll returns the keys it disabled and enable restores them', async () => {
        await installLocal('A.zip', [{ name: 'a.pak', data: 'A' }]);
        await installLocal('B.zip', [{ name: 'b.pak', data: 'B' }]);
        await mods.setEnabled(GAME_ID, 'local:b', false);
        const keys = await mods.disableAll(GAME_ID);
        expect(keys).toEqual(['local:a']);
        expect(await mods.counts(GAME_ID)).toEqual({ installed: 2, enabled: 0 });
        await mods.enable(GAME_ID, keys);
        expect(await mods.counts(GAME_ID)).toEqual({ installed: 2, enabled: 1 });
        expect(read('Pal/Content/Paks/~mods/a.pak')).toBe('A');
    });

    it('ignores conflicts with disabled mods', async () => {
        await installLocal('A.zip', [{ name: 'x.pak', data: 'A' }], { modName: 'A' });
        await mods.setEnabled(GAME_ID, 'local:a', false);
        await installLocal('B.zip', [{ name: 'x.pak', data: 'B' }], { modName: 'B' });
        expect(read('Pal/Content/Paks/~mods/x.pak')).toBe('B');
        await expect(mods.setEnabled(GAME_ID, 'local:a', true)).rejects.toMatchObject({ code: 'FILE_CONFLICT' });
    });
});

describe('nexus installs', () => {
    it('downloads into the cache layout and installs', async () => {
        addNexusFile(10, 100, [{ name: 'Thing/Thing_P.pak', data: 'v1' }]);
        await installNexus(10, 100);
        expect(env.downloads).toEqual(['10-100']);
        expect(existsSync(join(env.cacheDir, 'palworld', 'mods', '10-100-Mod10-10-100.zip'))).toBe(true);
        expect((await mods.list(GAME_ID))[0]).toMatchObject({ key: 'nexus:10', name: 'Nexus Mod 10', nexus: { modId: 10, fileId: 100 }, archiveAvailable: true });
        // Same file again: nothing to do, no second download.
        await installNexus(10, 100);
        expect(env.downloads).toEqual(['10-100']);
    });

    it('replaces an installed mod with a different file', async () => {
        addNexusFile(10, 100, [{ name: 'Old_P.pak', data: 'v1' }]);
        addNexusFile(10, 101, [{ name: 'New_P.pak', data: 'v2' }], { version: '2.0' });
        await installNexus(10, 100);
        await installNexus(10, 101);
        expect(existsSync(game('Pal/Content/Paks/~mods/Old_P.pak'))).toBe(false);
        expect(read('Pal/Content/Paks/~mods/New_P.pak')).toBe('v2');
        expect(manifestJson().mods).toHaveLength(1);
        expect(manifestJson().mods[0]?.nexus?.fileId).toBe(101);
    });

    it('keeps the old version when the replacement fails', async () => {
        await installLocal('Other.zip', [{ name: 'taken.pak', data: 'other' }], { modName: 'Other' });
        addNexusFile(10, 100, [{ name: 'Old_P.pak', data: 'v1' }]);
        addNexusFile(10, 101, [{ name: 'New_P.pak', data: 'v2' }, { name: 'taken.pak', data: 'v2' }]);
        await installNexus(10, 100);
        // The update would replace Other's file; cancelling at the question changes nothing.
        const ref = await mods.installNexus({ gameId: GAME_ID, modId: 10, fileId: 101 });
        await answerWhenAsked(ref.jobId, 'cancel');
        await expect(env.waitJob(ref.jobId)).rejects.toMatchObject({ code: 'CANCELLED' });
        expect(read('Pal/Content/Paks/~mods/Old_P.pak')).toBe('v1');
        expect(existsSync(game('Pal/Content/Paks/~mods/New_P.pak'))).toBe(false);
        expect(manifestJson().mods.find((m) => m.key === 'nexus:10')?.nexus?.fileId).toBe(100);
    });

    it('restores the old version when the new one fails after the old was moved aside', async () => {
        addNexusFile(10, 100, [{ name: 'Old_P.pak', data: 'v1' }, { name: 'Shared.pak', data: 'v1' }]);
        addNexusFile(10, 101, [{ name: 'Shared.pak', data: 'v2' }, { name: 'zblock.pak', data: 'v2' }]);
        await installNexus(10, 100);
        await mkdir(game('Pal/Content/Paks/~mods/zblock.pak'));
        await expect(installNexus(10, 101)).rejects.toMatchObject({ code: 'FILE_CONFLICT' });
        expect(read('Pal/Content/Paks/~mods/Old_P.pak')).toBe('v1');
        expect(read('Pal/Content/Paks/~mods/Shared.pak')).toBe('v1');
        const record = manifestJson().mods[0];
        expect(record?.nexus?.fileId).toBe(100);
        expect(record?.files.map((f) => f.path).sort()).toEqual(['Pal/Content/Paks/~mods/Old_P.pak', 'Pal/Content/Paks/~mods/Shared.pak']);
        expect(existsSync(game('uemodhub-backups'))).toBe(false);
    });

    it('reuses an archive from the old flat cache layout', async () => {
        addNexusFile(10, 100, [{ name: 'a.pak', data: 'flat' }]);
        await placeFile(join(env.cacheDir, 'Mod10-10-100.zip'), buildZip([{ name: 'a.pak', data: 'flat' }]));
        await installNexus(10, 100);
        expect(env.downloads).toEqual([]);
        expect(read('Pal/Content/Paks/~mods/a.pak')).toBe('flat');
    });

    it('sanitises untrusted file names from Nexus', async () => {
        addNexusFile(10, 100, [{ name: 'a.pak', data: 'x' }], { fileName: '..\\..\\evil:name?.zip' });
        await installNexus(10, 100);
        expect(readdirSync(join(env.cacheDir, 'palworld', 'mods'))).toEqual(['10-100-evil_name_.zip']);
    });

    it('checks that an nxm token matches the request', async () => {
        addNexusFile(10, 100, [{ name: 'a.pak', data: 'x' }]);
        env.nxmTokens.set('tok', { gameSlug: 'palworld', modId: 10, fileId: 999, key: 'k', expires: 1 });
        await expect(mods.installNexus({ gameId: GAME_ID, modId: 10, fileId: 100, nxmToken: 'tok' })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
        // A mismatched request does not use up the link: it still works for the mod it was for.
        expect(env.nxmTokens.has('tok')).toBe(true);
        await expect(mods.installNexus({ gameId: GAME_ID, modId: 10, fileId: 100, nxmToken: 'gone' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
        env.nexusState = { hasKey: true, account: null, rateLimits: null };
        env.nxmTokens.set('ok', { gameSlug: 'palworld', modId: 10, fileId: 100, key: 'k', expires: 1 });
        await installNexus(10, 100, 'ok');
        expect(read('Pal/Content/Paks/~mods/a.pak')).toBe('x');
    });

    it('keeps an nxm link usable when its download fails, and uses it up once the download succeeded', async () => {
        addNexusFile(10, 100, [{ name: 'a.pak', data: 'x' }]);
        env.nexusState = { hasKey: true, account: null, rateLimits: null };
        env.nxmTokens.set('tok', { gameSlug: 'palworld', modId: 10, fileId: 100, key: 'k', expires: Math.floor(Date.now() / 1000) + 3600 });
        env.failDownloads.add(10);
        await expect(installNexus(10, 100, 'tok')).rejects.toMatchObject({ code: 'NETWORK' });
        // The Nexus service still lists the link: the same one installs.
        expect(env.core.nexus.pendingNxm().map((request) => request.token)).toEqual(['tok']);
        env.failDownloads.delete(10);
        await installNexus(10, 100, 'tok');
        expect(read('Pal/Content/Paks/~mods/a.pak')).toBe('x');
        // Downloaded: the link is spent.
        expect(env.nxmTokens.has('tok')).toBe(false);
        await mods.uninstall(GAME_ID, 'nexus:10');
        await expect(mods.installNexus({ gameId: GAME_ID, modId: 10, fileId: 100, nxmToken: 'tok' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
});

describe('several files of one mod page', () => {
    it('installs an optional file next to the main one, and an update replaces exactly that file even when renamed', async () => {
        addNexusFile(20, 1, [{ name: 'Main_P.pak', data: 'main' }], { name: 'Main', category: 'main' });
        addNexusFile(20, 2, [{ name: 'OutfitA_P.pak', data: 'a1' }], { name: 'Outfit A v1', category: 'optional' });
        addNexusFile(20, 3, [{ name: 'OutfitA_P.pak', data: 'a2' }], { name: 'Outfit A (2.0)', category: 'optional', version: '2.0' });
        await installNexus(20, 1);
        await installNexus(20, 2);
        expect((await mods.list(GAME_ID)).map((m) => [m.key, m.nexus?.fileId])).toEqual([
            ['nexus:20', 1],
            ['nexus:20:2', 2],
        ]);
        // A newer upload under another name would be added next to it, unless the update says which file it replaces.
        await env.waitJob((await mods.installNexus({ gameId: GAME_ID, modId: 20, fileId: 3, replaces: 'nexus:20:2' })).jobId);
        expect((await mods.list(GAME_ID)).map((m) => [m.key, m.nexus?.fileId])).toEqual([
            ['nexus:20', 1],
            ['nexus:20:2', 3],
        ]);
        expect(read('Pal/Content/Paks/~mods/OutfitA_P.pak')).toBe('a2');
    });
});

describe('game configs from Nexus links', () => {
    /** A games manager that has a config installed under the key the download uses, and records what it is asked. */
    function stubConfigs(): { imported: { path: string; replace: boolean }[]; inspected: string[] } {
        const calls = { imported: [] as { path: string; replace: boolean }[], inspected: [] as string[] };
        const info = (path: string) => ({ path, key: 'stellar-blade', name: 'Stellar Blade', exists: true, downloads: { sources: [], patches: [], settings: [] } });
        env.core.games.configs = {
            inspectArchive: async (path: string) => {
                calls.inspected.push(path);
                expect(existsSync(path)).toBe(true);
                return info(path);
            },
            importArchive: async (path: string, replace: boolean) => {
                expect(existsSync(path)).toBe(true);
                // What the real one does (games/configs.ts): an installed config is only replaced when told to.
                if (!replace) throw Object.assign(new Error('A config for Stellar Blade is already installed.'), { code: 'INVALID_ARGS' });
                calls.imported.push({ path, replace });
                return info(path);
            },
        };
        return calls;
    }
    const link = (token: string): void => {
        addNexusFile(77, 700, [{ name: 'game.json', data: '{}' }]);
        env.nxmTokens.set(token, { gameSlug: 'stellarblade', modId: 77, fileId: 700, key: 'k', expires: 1 });
    };

    it('shows what the download is first, installs it only when asked to, and keeps no copy of it', async () => {
        const calls = stubConfigs();
        link('cfg');
        const toFile = vi.spyOn(env.core.downloads, 'toFile');
        // Looking is not installing: the download is held, and the prompt gets told a config would be replaced.
        expect(await mods.inspectGameConfigNxm('cfg')).toMatchObject({ key: 'stellar-blade', exists: true, downloads: { sources: [], patches: [] } });
        expect(calls.imported).toEqual([]);
        expect(env.nxmTokens.has('cfg')).toBe(false);
        // Nothing larger than a config archive is downloaded.
        expect(toFile.mock.calls[0]?.[2]).toMatchObject({ maxBytes: MAX_ARCHIVE_BYTES });
        expect(MAX_ARCHIVE_BYTES).toBeLessThan(200 * 1024 * 1024);

        expect(await mods.installGameConfigNxm('cfg', true)).toMatchObject({ key: 'stellar-blade' });
        expect(calls.imported).toEqual([{ path: calls.inspected[0], replace: true }]);
        // The same download was used, and it is gone afterwards.
        expect(toFile).toHaveBeenCalledTimes(1);
        expect(existsSync(calls.inspected[0] ?? '')).toBe(false);
        expect(readdirSync(env.tempDir)).toEqual([]);
        expect(existsSync(join(env.cacheDir, 'game-configs'))).toBe(false);
    });

    it('never replaces an installed config from a link unless the user agreed to', async () => {
        const calls = stubConfigs();
        link('cfg');
        await expect(mods.installGameConfigNxm('cfg', false)).rejects.toMatchObject({ code: 'INVALID_ARGS' });
        expect(calls.imported).toEqual([]);
        expect(readdirSync(env.tempDir)).toEqual([]);
    });

    it('drops the held download when the user says no', async () => {
        const calls = stubConfigs();
        link('cfg');
        await mods.inspectGameConfigNxm('cfg');
        expect(existsSync(calls.inspected[0] ?? '')).toBe(true);
        await mods.discardGameConfigNxm('cfg');
        expect(readdirSync(env.tempDir)).toEqual([]);
        // The link is used up: a late confirmation installs nothing.
        await expect(mods.installGameConfigNxm('cfg', true)).rejects.toMatchObject({ code: 'NOT_FOUND' });
        expect(calls.imported).toEqual([]);
    });

    it('can look at a config link again after its download failed', async () => {
        stubConfigs();
        link('cfg');
        env.nxmTokens.set('cfg', { gameSlug: 'stellarblade', modId: 77, fileId: 700, key: 'k', expires: Math.floor(Date.now() / 1000) + 3600 });
        const toFile = vi.spyOn(env.core.downloads, 'toFile').mockRejectedValueOnce(new AppError('NETWORK', 'download failed'));
        await expect(mods.inspectGameConfigNxm('cfg')).rejects.toMatchObject({ code: 'NETWORK' });
        expect(env.core.nexus.pendingNxm().map((request) => request.token)).toEqual(['cfg']);
        expect(await mods.inspectGameConfigNxm('cfg')).toMatchObject({ key: 'stellar-blade' });
        expect(toFile).toHaveBeenCalledTimes(2);
    });
});

describe('verify / repair / updates', () => {
    it('reports missing and modified files and repairs them', async () => {
        await installLocal('A.zip', [{ name: 'a.pak', data: 'A' }, { name: 'b.pak', data: 'B' }]);
        await rm(game('Pal/Content/Paks/~mods/a.pak'));
        await writeFile(game('Pal/Content/Paks/~mods/b.pak'), 'X');
        const [report] = await mods.verify(GAME_ID);
        expect(report).toMatchObject({ ok: false, missing: ['Pal/Content/Paks/~mods/a.pak'], modified: ['Pal/Content/Paks/~mods/b.pak'] });
        const ref = await mods.repair(GAME_ID, 'local:a');
        await env.waitJob(ref.jobId);
        expect(read('Pal/Content/Paks/~mods/a.pak')).toBe('A');
        expect(read('Pal/Content/Paks/~mods/b.pak')).toBe('B');
        expect((await mods.verify(GAME_ID, 'local:a'))[0]?.ok).toBe(true);
    });

    it('keeps a game file that a game update rewrote when the mod is repaired, instead of putting the stale original back', async () => {
        const intro = 'Pal/Content/Movies/Intro.bk2';
        await placeFile(game(intro), 'ORIGINAL v1');
        await installLocal('Movie.zip', [{ name: 'Intro.bk2', data: 'MODDED' }, { name: 'Outro.bk2', data: 'MODDED' }]);
        // A game patch rewrote the movie after the mod replaced it.
        await writeFile(game(intro), 'GAME UPDATE v2');
        const ref = await mods.repair(GAME_ID, 'local:movie');
        await env.waitJob(ref.jobId);
        expect(read(intro)).toBe('MODDED');
        expect(env.core.jobs.list().find((j) => j.id === ref.jobId)?.notices.join(' ')).toContain("kept as the game's files");
        expect((await mods.verify(GAME_ID, 'local:movie'))[0]?.ok).toBe(true);
        // Uninstalling gives the game its current file back, not the one from before the patch.
        await mods.uninstall(GAME_ID, 'local:movie');
        expect(read(intro)).toBe('GAME UPDATE v2');
        expect(existsSync(game('Pal/Content/Movies/Outro.bk2'))).toBe(false);
    });

    it('does the same when the mod is updated to another version, also when the new version no longer has the file', async () => {
        const intro = 'Pal/Content/Movies/Intro.bk2';
        await placeFile(game(intro), 'ORIGINAL v1');
        addNexusFile(30, 300, [{ name: 'Intro.bk2', data: 'MOD 1.0' }, { name: 'a.pak', data: 'a1' }], { version: '1.0' });
        addNexusFile(30, 301, [{ name: 'a.pak', data: 'a2' }], { version: '1.1' });
        await installNexus(30, 300);
        await writeFile(game(intro), 'GAME UPDATE v2');
        await installNexus(30, 301);
        expect(read(intro)).toBe('GAME UPDATE v2');
        expect(read('Pal/Content/Paks/~mods/a.pak')).toBe('a2');
        expect(filesOf('nexus:30')).toEqual(['Pal/Content/Paks/~mods/a.pak']);
        await mods.uninstall(GAME_ID, 'nexus:30');
        expect(read(intro)).toBe('GAME UPDATE v2');
    });

    it('still replaces the mod\'s own files that changed, and puts an unchanged replaced game file back as before', async () => {
        const intro = 'Pal/Content/Movies/Intro.bk2';
        await placeFile(game(intro), 'ORIGINAL');
        await installLocal('Movie.zip', [{ name: 'Intro.bk2', data: 'MODDED' }, { name: 'Outro.bk2', data: 'MODDED' }]);
        await writeFile(game('Pal/Content/Movies/Outro.bk2'), 'edited by hand');
        await env.waitJob((await mods.repair(GAME_ID, 'local:movie')).jobId);
        expect(read('Pal/Content/Movies/Outro.bk2')).toBe('MODDED');
        await mods.uninstall(GAME_ID, 'local:movie');
        expect(read(intro)).toBe('ORIGINAL');
        expect(existsSync(game('uemodhub-backups'))).toBe(false);
    });

    it('finds newer main files', async () => {
        addNexusFile(10, 100, [{ name: 'a.pak', data: 'x' }], { version: '1.0' });
        await installNexus(10, 100);
        expect(await mods.checkUpdates(GAME_ID)).toEqual([]);
        addNexusFile(10, 105, [{ name: 'a.pak', data: 'y' }], { version: '1.1' });
        expect(await mods.checkUpdates(GAME_ID)).toEqual([
            expect.objectContaining({ modKey: 'nexus:10', installedFileId: 100, latestFileId: 105, latestVersion: '1.1' }),
        ]);
    });
});

describe('damaged or unreadable records', () => {
    it('tells the user once when the mod list is damaged, keeps the mods it could read, and leaves the file alone', async () => {
        await installLocal('A.zip', [{ name: 'a.pak', data: 'A' }], { modName: 'Mod A' });
        const path = join(env.gameRoot, MANIFEST_FILE);
        const manifest = JSON.parse(readFileSync(path, 'utf8')) as { mods: Record<string, unknown>[] };
        manifest.mods.push({ ...manifest.mods[0], key: 'local:broken', name: 'Broken', files: 'not a list' });
        const damaged = JSON.stringify(manifest);
        await writeFile(path, damaged);

        expect((await mods.list(GAME_ID)).map((m) => m.key)).toEqual(['local:mod-a']);
        await mods.list(GAME_ID);
        await mods.counts(GAME_ID);
        const told = env.core.jobs.list().filter((job) => job.notices.some((notice) => notice.includes('is damaged')));
        expect(told).toHaveLength(1);
        expect(told[0]?.notices[0]).toContain('Broken');
        expect(told[0]).toMatchObject({ gameId: GAME_ID, state: 'done' });
        // Listing never rewrites the file.
        expect(readFileSync(path, 'utf8')).toBe(damaged);

        // The next change keeps a copy of the damaged file beside the new one.
        await mods.setEnabled(GAME_ID, 'local:mod-a', false);
        const copies = readdirSync(env.gameRoot).filter((name) => name.startsWith(`${MANIFEST_FILE}.corrupt-`));
        expect(copies).toHaveLength(1);
        expect(readFileSync(join(env.gameRoot, copies[0]!), 'utf8')).toBe(damaged);
    });

    it('does not clear "unused" downloads while a game\'s mods cannot be read', async () => {
        await installLocal('A.zip', [{ name: 'a.pak', data: 'A' }], { modName: 'Mod A' });
        await installLocal('B.zip', [{ name: 'b.pak', data: 'B' }], { modName: 'Mod B' });
        await mods.uninstall(GAME_ID, 'local:mod-b');
        const cached = async (): Promise<string[]> => (await mods.cacheList()).map((archive) => archive.fileName).sort();
        const before = await cached();
        expect(before).toHaveLength(2);

        // The game cannot be looked at (its drive is not there): what it uses is unknown.
        const resolve = env.core.games.resolve;
        env.core.games.resolve = async () => {
            throw new AppError('GAME_INVALID', 'The game folder is missing');
        };
        await expect(mods.cacheClearUnused()).rejects.toMatchObject({ code: 'IO', message: expect.stringContaining('Nothing was deleted') });
        env.core.games.resolve = resolve;
        expect(await cached()).toEqual(before);

        // A manifest from a newer version cannot be read either.
        const path = join(env.gameRoot, MANIFEST_FILE);
        const valid = readFileSync(path, 'utf8');
        await writeFile(path, JSON.stringify({ ...(JSON.parse(valid) as object), version: 2 }));
        await expect(mods.cacheClearUnused()).rejects.toMatchObject({ code: 'IO' });
        expect(await cached()).toEqual(before);

        // Readable again: only the archive nothing uses goes.
        await writeFile(path, valid);
        expect((await mods.cacheClearUnused()).freedBytes).toBeGreaterThan(0);
        expect(await cached()).toHaveLength(1);
        expect((await mods.list(GAME_ID))[0]).toMatchObject({ key: 'local:mod-a', archiveAvailable: true });
    });
});

describe('local archives', () => {
    it('validates renderer-supplied paths', async () => {
        await expect(mods.checkLocalArchive('relative.zip')).rejects.toMatchObject({ code: 'INVALID_ARGS' });
        await expect(mods.checkLocalArchive(join(env.dir, 'missing.zip'))).rejects.toMatchObject({ code: 'ARCHIVE_MISSING' });
        await placeFile(join(env.dir, 'x.exe'), 'MZ');
        await expect(mods.checkLocalArchive(join(env.dir, 'x.exe'))).rejects.toMatchObject({ code: 'ARCHIVE_INVALID' });
        await mkdir(join(env.dir, 'folder.zip'));
        await expect(mods.checkLocalArchive(join(env.dir, 'folder.zip'))).rejects.toMatchObject({ code: 'ARCHIVE_INVALID' });
        await expect(mods.checkLocalArchive('\\\\server\\share\\x.zip')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    });

    it('previews an archive including logic-mod detection, without changing anything', async () => {
        const archivePath = await writeArchive('Logic_Mod.zip', [{ name: 'Logic/BP_P.pak', data: Buffer.from('....ModActor.uasset....') }, { name: 'readme.md', data: 'x' }]);
        const preview = await mods.previewLocal({ gameId: GAME_ID, archivePath });
        expect(preview).toMatchObject({ suggestedName: 'Logic Mod', suggestedTarget: 'logicMods', skipped: [{ path: 'readme.md', reason: "Outside the mod's folder" }] });
        expect(preview.entries.map((e) => e.path)).toEqual(['Logic/', 'Logic/BP_P.pak', 'readme.md']);
        expect(preview.placed).toEqual([{ path: 'Logic/BP_P.pak', dest: 'Pal/Content/Paks/LogicMods/BP_P.pak', rule: 'builtin:pak-logic' }]);
        // LogicMods are loaded by UE4SS, which this game folder does not have.
        expect(preview.needs).toEqual([{ id: 'ue4ss', kind: 'loader', name: 'UE4SS', installed: false, nexus: null }]);
        expect(existsSync(join(env.gameRoot, MANIFEST_FILE))).toBe(false);
        expect(readdirSync(env.tempDir)).toEqual([]);
    });

    it("uses the game's own install rules and reports missing frameworks", async () => {
        env.game.definition.install = {
            units: [{ id: 'game:schema', markerFolder: ['raw'], to: 'ue4ssMods', sub: 'Framework/mods', needs: 'framework' }],
            targetNeeds: { ue4ssMods: null },
            frameworks: { framework: { name: 'Framework', nexusModId: 77, providedBy: [{ in: 'ue4ssMods', path: 'Framework/dlls/main.dll' }] } },
        };
        try {
            const archivePath = await writeArchive('Schema.zip', [{ name: 'Cool/raw/items.json', data: '{}' }]);
            const preview = await mods.previewLocal({ gameId: GAME_ID, archivePath });
            expect(preview.placed).toEqual([{ path: 'Cool/raw/items.json', dest: 'Pal/Binaries/Win64/Mods/Framework/mods/Cool/raw/items.json', rule: 'game:schema' }]);
            expect(preview.needs).toEqual([{ id: 'framework', kind: 'framework', name: 'Framework', installed: false, nexus: { game: 'palworld', modId: 77 } }]);

            const ref = await mods.installLocal({ gameId: GAME_ID, archivePath });
            await env.waitJob(ref.jobId);
            const log = env.core.jobs.list().find((job) => job.id === ref.jobId)?.log ?? [];
            expect(log).toContainEqual(expect.objectContaining({ level: 'warn', text: expect.stringContaining('needs Framework, which is not installed') }));
            expect(log).toContainEqual(expect.objectContaining({ text: '1 file(s) into Pal/Binaries/Win64/Mods/Framework/mods/Cool/raw (rule game:schema)' }));

            // The install created Framework/mods/…, which is not the framework. Its own file is.
            expect((await mods.previewLocal({ gameId: GAME_ID, archivePath })).needs[0]?.installed).toBe(false);
            await placeFile(join(env.paths.ue4ssMods, 'Framework', 'dlls', 'main.dll'), 'MZ');
            expect((await mods.previewLocal({ gameId: GAME_ID, archivePath })).needs[0]?.installed).toBe(true);
        } finally {
            delete env.game.definition.install;
        }
    });

    it('never modifies the source archive', async () => {
        const archivePath = await writeArchive('A.zip', [{ name: 'a.pak', data: 'A' }]);
        const before = await readFile(archivePath);
        const ref = await mods.installLocal({ gameId: GAME_ID, archivePath });
        await env.waitJob(ref.jobId);
        expect(await readFile(archivePath)).toEqual(before);
    });
});

describe('legacy config', () => {
    it('lists mods from palhub.config.json, and keeps it as palhub.config.json.imported once the list is saved', async () => {
        const legacy = {
            mods: {
                '489': {
                    root: join(env.gameRoot, 'Pal', 'Content', 'Paks', '~mods'),
                    version: '2.3',
                    file_id: 6181,
                    file_name: 'DekPalDetails-489-2-3-1719888927.zip',
                    entries: ['DekPalDetails_P.pak'],
                },
            },
            ue4ss: { version: 'x' },
        };
        const text = JSON.stringify(legacy);
        await writeFile(join(env.gameRoot, 'palhub.config.json'), text);
        await placeFile(game('Pal/Content/Paks/~mods/DekPalDetails_P.pak'), 'p');
        const [mod] = await mods.list(GAME_ID);
        expect(mod).toMatchObject({ key: 'nexus:489', name: 'DekPalDetails', version: '2.3', target: 'pakMods', files: ['Pal/Content/Paks/~mods/DekPalDetails_P.pak'] });
        await mods.uninstall(GAME_ID, 'nexus:489');
        expect(existsSync(game('Pal/Content/Paks/~mods/DekPalDetails_P.pak'))).toBe(false);
        expect(existsSync(join(env.gameRoot, 'palhub.config.json'))).toBe(false);
        expect(readFileSync(join(env.gameRoot, 'palhub.config.json.imported'), 'utf8')).toBe(text);
        expect(await mods.list(GAME_ID)).toEqual([]);
    });

    it("never deletes a replaced movie whose .bak the old app's record points at but is missing", async () => {
        const legacy = { mods: { '77': { root: join(env.gameRoot, 'Pal', 'Content', 'Movies'), file_id: 1, file_name: 'M-77-1.zip', entries: ['Intro.bk2', 'Extra.bk2'] } } };
        await writeFile(join(env.gameRoot, 'palhub.config.json'), JSON.stringify(legacy));
        await placeFile(game('Pal/Content/Movies/Intro.bk2'), 'MAYBE THE ORIGINAL');
        await placeFile(game('Pal/Content/Movies/Extra.bk2'), 'MODDED');
        await placeFile(game('Pal/Content/Movies/Extra.bk2.bak'), 'ORIGINAL');
        await mods.uninstall(GAME_ID, 'nexus:77');
        expect(read('Pal/Content/Movies/Intro.bk2')).toBe('MAYBE THE ORIGINAL');
        expect(read('Pal/Content/Movies/Extra.bk2')).toBe('ORIGINAL');
        expect(existsSync(game('Pal/Content/Movies/Extra.bk2.bak'))).toBe(false);
    });
});
