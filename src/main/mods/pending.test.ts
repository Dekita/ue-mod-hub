/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/pending.test.ts
*
* Tests what becomes of a mod change that could neither finish nor be undone (the game holds a
* file), in a real game folder: its journal is never replaced by the next change, it is finished
* whatever was saved after it, and undoing it never costs a file.
*
*/
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@shared/errors';
import { buildZip } from '../archive/testing/zip-writer';
import type * as AtomicWrite from '../base/atomic-write';
import { MANIFEST_FILE, MOD_BACKUP_DIR, MOD_JOURNAL_FILE } from '../game-files/app-files';
import type * as FsUtil from './fsutil';
import { createFullModsService } from './service';
import type { FullModsService } from './service';
import { GAME_ID, createFakeEnv, placeFile } from './testing/fake-env';
import type { FakeEnv } from './testing/fake-env';

/**
 * Moves that fail (paths with forward slashes), as when the game holds the file. `onceMoved`: a move
 * that went through and makes its file stay where it now is.
 */
const held = vi.hoisted(() => ({
    blocked: null as null | ((from: string, to: string) => boolean),
    stays: new Set<string>(),
    onceMoved: null as null | ((from: string, to: string) => boolean),
    /** Saves of the manifest that fail, counted down. */
    failSaves: 0,
}));
vi.mock('./fsutil', async (importOriginal) => {
    const real = await importOriginal<typeof FsUtil>();
    const slash = (path: string): string => path.split(sep).join('/');
    return {
        ...real,
        moveFile: (async (from, to) => {
            if (held.blocked?.(slash(from), slash(to)) || held.stays.has(slash(from))) throw Object.assign(new Error(`EBUSY: resource busy or locked, rename '${from}'`), { code: 'EBUSY' });
            await real.moveFile(from, to);
            if (held.onceMoved?.(slash(from), slash(to))) held.stays.add(slash(to));
        }) as typeof real.moveFile,
    };
});
vi.mock('../base/atomic-write', async (importOriginal) => {
    const real = await importOriginal<typeof AtomicWrite>();
    return {
        ...real,
        writeFileAtomic: async (path: string, content: string | Uint8Array, options?: Parameters<typeof real.writeFileAtomic>[2]) => {
            if (path.endsWith('uemodhub.json') && held.failSaves > 0) {
                held.failSaves--;
                throw Object.assign(new Error('simulated I/O error'), { code: 'EIO' });
            }
            return real.writeFileAtomic(path, content, options);
        },
    };
});

const MODS = 'Pal/Content/Paks/~mods';
const INTRO = 'Pal/Content/Movies/Intro.bk2';
let env: FakeEnv;
let mods: FullModsService;

beforeEach(async () => {
    env = await createFakeEnv();
    mods = createFullModsService(env.core);
    release();
});
afterEach(async () => {
    await env.cleanup();
});

/** The game lets go of everything. */
function release(): void {
    held.blocked = null;
    held.onceMoved = null;
    held.stays.clear();
    held.failSaves = 0;
}

const inGame = (rel: string): string => join(env.gameRoot, ...rel.split('/'));
const read = (rel: string): string | null => (existsSync(inGame(rel)) ? readFileSync(inGame(rel), 'utf8') : null);
const parkRel = (key: string, rel: string): string => `${MOD_BACKUP_DIR}/disabled/${key}/${rel}`;
const journal = (): { key: string; putBack?: boolean } | null => {
    const text = read(MOD_JOURNAL_FILE);
    return text === null ? null : (JSON.parse(text) as { key: string; putBack?: boolean });
};
const recorded = (key: string): { enabled: boolean; parked?: boolean; files: { path: string }[] } | undefined =>
    (JSON.parse(read(MANIFEST_FILE) ?? '{"mods":[]}') as { mods: { key: string; enabled: boolean; parked?: boolean; files: { path: string }[] }[] }).mods.find((m) => m.key === key);
const recordedFiles = (key: string): string[] => (recorded(key)?.files ?? []).map((f) => f.path.split('/').pop() ?? '').sort();

async function installLocal(name: string, files: string[]): Promise<void> {
    const archivePath = join(env.dir, 'downloads', name);
    await placeFile(archivePath, buildZip(files.map((file) => ({ name: file, data: `${name}:${file}` }))));
    await env.waitJob((await mods.installLocal({ gameId: GAME_ID, archivePath })).jobId);
}

const failure = (run: Promise<unknown>): Promise<AppError | null> =>
    run.then(
        () => null,
        (error: unknown) => AppError.from(error),
    );

/** A's second file cannot leave the game, and its first cannot come back out of the park folder. */
function holdHalfOfA(): void {
    held.blocked = (from, to) => from.endsWith(`${MODS}/a2.pak`) || (from.includes('/disabled/local-a/') && to.endsWith(`${MODS}/a1.pak`));
}

describe('a change that is left half done inside a run over several mods', () => {
    it('is not written over by turning the next mod off', async () => {
        await installLocal('A.zip', ['a1.pak', 'a2.pak']);
        await installLocal('B.zip', ['b.pak']);
        holdHalfOfA();
        const error = await failure(mods.disableAll(GAME_ID));
        expect(error).toMatchObject({ code: 'IO', message: expect.stringMatching(/"A" could not be moved/) });

        // A is half parked and its journal says so; B was not touched while that stands.
        expect(journal()).toMatchObject({ key: 'local:a', putBack: true });
        expect(read(parkRel('local-a', `${MODS}/a1.pak`))).toBe('A.zip:a1.pak');
        expect(recordedFiles('local:a')).toEqual(['a2.pak']);
        expect(recorded('local:b')).toMatchObject({ enabled: true });
        expect(read(`${MODS}/b.pak`)).toBe('B.zip:b.pak');

        // Once the game lets go, the next operation puts A back whole.
        release();
        expect((await mods.verify(GAME_ID)).map((report) => report.ok)).toEqual([true, true]);
        expect(read(`${MODS}/a1.pak`)).toBe('A.zip:a1.pak');
        expect(recordedFiles('local:a')).toEqual(['a1.pak', 'a2.pak']);
        expect(journal()).toBeNull();
        expect(existsSync(inGame(MOD_BACKUP_DIR))).toBe(false);
    });

    it('is not written over by turning the next mod on', async () => {
        await installLocal('A.zip', ['a1.pak', 'a2.pak']);
        await installLocal('B.zip', ['b.pak']);
        await mods.disableAll(GAME_ID);
        // A's first file reaches the game and stays there; its second cannot leave the park folder.
        held.blocked = (from) => from.endsWith(`local-a/${MODS}/a2.pak`);
        held.onceMoved = (_from, to) => to.endsWith(`${MODS}/a1.pak`) && !to.includes('/disabled/');
        // Both are reported: A failed, and B was not started while A's change stands.
        expect((await mods.enable(GAME_ID, ['local:a', 'local:b'])).failed).toEqual(['local:a', 'local:b']);

        // A's journal still says where its files are, and B is still parked.
        expect(journal()).toMatchObject({ key: 'local:a' });
        expect(read(`${MODS}/a1.pak`)).toBe('A.zip:a1.pak');
        expect(read(parkRel('local-a', `${MODS}/a2.pak`))).toBe('A.zip:a2.pak');
        expect(recorded('local:b')).toMatchObject({ enabled: false });
        expect(read(parkRel('local-b', `${MODS}/b.pak`))).toBe('B.zip:b.pak');

        release();
        expect((await mods.enable(GAME_ID, ['local:a', 'local:b'])).failed).toEqual([]);
        expect(await mods.counts(GAME_ID)).toEqual({ installed: 2, enabled: 2 });
        expect((await mods.verify(GAME_ID)).map((report) => report.ok)).toEqual([true, true]);
        expect(journal()).toBeNull();
        expect(existsSync(inGame(MOD_BACKUP_DIR))).toBe(false);
    });

    it('leaves the mods turned off before it named, not silently off', async () => {
        await installLocal('B.zip', ['b.pak']);
        await installLocal('A.zip', ['a1.pak', 'a2.pak']);
        holdHalfOfA();
        const error = await failure(mods.disableAll(GAME_ID));
        expect(error?.message).toContain('could not be re-enabled: local:b');
        release();
        await mods.setEnabled(GAME_ID, 'local:b', true);
        expect((await mods.verify(GAME_ID)).map((report) => report.ok)).toEqual([true, true]);
        expect(await mods.counts(GAME_ID)).toEqual({ installed: 2, enabled: 2 });
    });
});

describe('files that could not be put back after a failure', () => {
    it('are put back by the next operation when the manifest could not be saved either', async () => {
        await installLocal('A.zip', ['a1.pak', 'a2.pak']);
        holdHalfOfA();
        held.failSaves = 1;
        expect(await failure(mods.setEnabled(GAME_ID, 'local:a', false))).toMatchObject({ code: 'IO' });
        // The manifest still lists both files as in the game; one of them is in the park folder.
        expect(recordedFiles('local:a')).toEqual(['a1.pak', 'a2.pak']);
        expect(read(`${MODS}/a1.pak`)).toBeNull();
        expect(journal()).toMatchObject({ key: 'local:a', putBack: true });

        release();
        expect((await mods.verify(GAME_ID)).map((report) => report.ok)).toEqual([true]);
        expect(read(`${MODS}/a1.pak`)).toBe('A.zip:a1.pak');
        expect(recorded('local:a')).toMatchObject({ enabled: true });
        expect(journal()).toBeNull();
        expect(existsSync(inGame(MOD_BACKUP_DIR))).toBe(false);
    });
});

describe('a disable that fails and puts everything back', () => {
    it('keeps what else was in the park folder', async () => {
        await installLocal('A.zip', ['a1.pak', 'a2.pak']);
        // Left by an earlier disable: an older copy kept beside, and a file that was never the mod's.
        const kept = parkRel('local-a', `${MODS}/a1.pak.kept`);
        const stray = parkRel('local-a', 'notes.txt');
        await placeFile(inGame(kept), 'older copy');
        await placeFile(inGame(stray), 'mine');
        held.blocked = (from) => from.endsWith(`${MODS}/a2.pak`);
        expect(await failure(mods.setEnabled(GAME_ID, 'local:a', false))).toMatchObject({ code: 'IO' });

        expect((await mods.verify(GAME_ID)).map((report) => report.ok)).toEqual([true]);
        expect(read(kept)).toBe('older copy');
        expect(read(stray)).toBe('mine');
        expect(journal()).toBeNull();
    });
});

describe('undoing a re-enable that fails', () => {
    it("never puts the file that was in the way back over the mod's only copy", async () => {
        await installLocal('A.zip', ['a1.pak', 'a2.pak']);
        await mods.setEnabled(GAME_ID, 'local:a', false);
        await placeFile(inGame(`${MODS}/a1.pak`), 'FOREIGN');
        // a1 goes in over the foreign file and then cannot be taken out again; a2 cannot go in.
        held.blocked = (from) => from.endsWith(`local-a/${MODS}/a2.pak`);
        held.onceMoved = (from, to) => from.includes('/disabled/') && to.endsWith(`${MODS}/a1.pak`);
        expect(await failure(mods.setEnabled(GAME_ID, 'local:a', true))).toMatchObject({ code: 'IO' });

        // The mod's file is still the one in the game, and the foreign file is safe beside the backups.
        expect(read(`${MODS}/a1.pak`)).toBe('A.zip:a1.pak');
        expect(read(`${MOD_BACKUP_DIR}/local-a/${MODS}/a1.pak`)).toBe('FOREIGN');
        expect(journal()).toMatchObject({ key: 'local:a' });

        release();
        await mods.verify(GAME_ID);
        expect(read(`${MODS}/a1.pak`)).toBe('FOREIGN');
        expect(read(parkRel('local-a', `${MODS}/a1.pak`))).toBe('A.zip:a1.pak');
        expect(read(parkRel('local-a', `${MODS}/a2.pak`))).toBe('A.zip:a2.pak');
        expect(recorded('local:a')).toMatchObject({ enabled: false, parked: true });
        expect(journal()).toBeNull();
    });
});

describe('an install that was killed while a file was copied in from another drive', () => {
    const full = Buffer.from('THE WHOLE NEW FILE');
    const backup = `${MOD_BACKUP_DIR}/local-x/${INTRO}`;
    const entry = { dest: INTRO, backup, placed: { size: full.length, sha1: createHash('sha1').update(full).digest('hex') } };
    const cutShort = (): void =>
        writeFileSync(
            inGame(MOD_JOURNAL_FILE),
            JSON.stringify({ format: 'uemodhub.journal', version: 1, op: 'install', key: 'local:x', before: null, aside: null, placing: { source: null, entries: [entry] }, discard: [] }),
        );

    it('removes the copy that never became the file', async () => {
        await placeFile(inGame(backup), 'ORIGINAL');
        await placeFile(inGame(`${INTRO}.uemodhub-part`), 'THE WHO');
        cutShort();
        await mods.verify(GAME_ID);
        expect(read(INTRO)).toBe('ORIGINAL');
        expect(read(`${INTRO}.uemodhub-part`)).toBeNull();
        expect(existsSync(inGame(MOD_BACKUP_DIR))).toBe(false);
        expect(journal()).toBeNull();
    });

    it('takes half a file under the real name (as older versions left it) for what the install placed', async () => {
        await placeFile(inGame(backup), 'ORIGINAL');
        await placeFile(inGame(INTRO), 'THE WHO');
        cutShort();
        await mods.verify(GAME_ID);
        expect(read(INTRO)).toBe('ORIGINAL');
        expect(existsSync(inGame(MOD_BACKUP_DIR))).toBe(false);
        expect(journal()).toBeNull();
    });

    it('still leaves a file alone where nothing was before and it is not the one being placed', async () => {
        await placeFile(inGame(INTRO), 'SOMETHING ELSE');
        writeFileSync(
            inGame(MOD_JOURNAL_FILE),
            JSON.stringify({ format: 'uemodhub.journal', version: 1, op: 'install', key: 'local:x', before: null, aside: null, placing: { source: null, entries: [{ ...entry, backup: null }] }, discard: [] }),
        );
        await mods.verify(GAME_ID);
        expect(read(INTRO)).toBe('SOMETHING ELSE');
        expect(journal()).toBeNull();
    });
});
