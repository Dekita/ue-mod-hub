/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/overlap.test.ts
*
* Tests mods installed over each other's files, in a real game folder: each of them can still be
* turned off, updated and uninstalled, also when an attempt was not saved and is made again, and the
* game's own file is what is left when the last of them is gone.
*
*/
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildZip } from '../archive/testing/zip-writer';
import type * as AtomicWrite from '../base/atomic-write';
import { nullLogger } from '../base/logger';
import { MANIFEST_FILE, MOD_BACKUP_DIR, MOD_JOURNAL_FILE } from '../game-files/app-files';
import { gameContextFor } from './context';
import { installStaged, loadManifest, removeMod, stageArchive, unparkMod } from './installer';
import type { GameContext } from './placement';
import { createFullModsService } from './service';
import type { FullModsService } from './service';
import type { ModRecord } from './store/manifest';
import { GAME_ID, createFakeEnv, placeFile } from './testing/fake-env';
import type { FakeEnv } from './testing/fake-env';

/** Saves of the manifest that fail, counted down: 1 fails the next one only. */
const saves = vi.hoisted(() => ({ failNext: 0 }));
vi.mock('../base/atomic-write', async (importOriginal) => {
    const real = await importOriginal<typeof AtomicWrite>();
    return {
        ...real,
        writeFileAtomic: async (path: string, content: string | Uint8Array, options?: Parameters<typeof real.writeFileAtomic>[2]) => {
            if (path.endsWith('uemodhub.json') && saves.failNext > 0) {
                saves.failNext--;
                throw Object.assign(new Error('simulated I/O error'), { code: 'EIO' });
            }
            return real.writeFileAtomic(path, content, options);
        },
    };
});

/** A file of the game's that mod B replaces, and mod A replaces B's copy of. */
const INTRO = 'Pal/Content/Movies/Intro.bk2';
const MODS = 'Pal/Content/Paks/~mods';
/** A file both mods bring that the game does not have. */
const SHARED = `${MODS}/Shared_P.pak`;
const A = 'local:a';
const B = 'local:b';
const C = 'local:c';

let env: FakeEnv;
let ctx: GameContext;
let mods: FullModsService;

beforeEach(async () => {
    env = await createFakeEnv();
    ctx = gameContextFor(env.game, nullLogger);
    mods = createFullModsService(env.core);
    saves.failNext = 0;
    await placeFile(game(INTRO), 'ORIGINAL');
});
afterEach(async () => {
    await env.cleanup();
});

const game = (rel: string): string => join(env.gameRoot, ...rel.split('/'));
const read = (rel: string): string | null => (existsSync(game(rel)) ? readFileSync(game(rel), 'utf8') : null);
const parked = (key: string, rel: string): string | null => read(`${MOD_BACKUP_DIR}/disabled/${key.replace(':', '-')}/${rel}`);
const record = async (key: string): Promise<ModRecord | null> => (await loadManifest(ctx)).mods.find((m) => m.key === key) ?? null;
const paths = async (key: string): Promise<string[]> => ((await record(key))?.files ?? []).map((f) => f.path).sort();
const allOk = async (): Promise<boolean> => (await mods.verify(GAME_ID)).every((report) => report.ok);

/** Installs `files` (archive name → content; movies go to Movies, paks to ~mods) as the mod `key`. */
async function install(key: string, files: Record<string, string>, over = false): Promise<void> {
    const archive = join(env.dir, 'downloads', `${key.replace(':', '-')}-${Math.random().toString(16).slice(2)}.zip`);
    await placeFile(archive, buildZip(Object.entries(files).map(([name, data]) => ({ name, data }))));
    const staged = await stageArchive({ archives: env.core.archives, tempDir: env.tempDir }, archive);
    try {
        const meta = { key, source: 'local' as const, name: key.slice(6).toUpperCase(), version: '1', nexus: null, archive: null, pictureUrl: null, summary: null, requestedTarget: 'auto' as const };
        await installStaged(ctx, staged, { ...meta, ...(over ? { overwriteManaged: true } : {}) });
    } finally {
        await staged.cleanup();
    }
}

/** B replaced the game's movie, then A was installed over B's copy of it. */
async function movieOverlap(): Promise<void> {
    await install(B, { 'Intro.bk2': 'B movie', 'OnlyB_P.pak': 'b pak' });
    await install(A, { 'Intro.bk2': 'A movie' }, true);
    expect(read(INTRO)).toBe('A movie');
    expect(await paths(B)).toEqual([`${MODS}/OnlyB_P.pak`]);
}

/** Both bring a pak the game does not have; A was installed over B's. */
async function pakOverlap(): Promise<void> {
    await install(B, { 'Shared_P.pak': 'B shared', 'OnlyB_P.pak': 'b pak' });
    await install(A, { 'Shared_P.pak': 'A shared', 'OnlyA_P.pak': 'a pak' }, true);
    expect(read(SHARED)).toBe('A shared');
}

/** Nothing of either mod is left, and the game's movie is the game's. */
async function expectVanilla(): Promise<void> {
    expect(read(INTRO)).toBe('ORIGINAL');
    expect(existsSync(game(MOD_BACKUP_DIR))).toBe(false);
    expect(existsSync(game(MOD_JOURNAL_FILE))).toBe(false);
    expect((await loadManifest(ctx)).mods).toEqual([]);
}

describe('a mod whose replaced game file is under another mod', () => {
    it('can be turned off and on again, and everything comes back in its order', async () => {
        await movieOverlap();
        await removeMod(ctx, B, 'disable');
        // A's file is untouched, and B still keeps the game's original for when A is gone.
        expect(read(INTRO)).toBe('A movie');
        expect(await record(B)).toMatchObject({ enabled: false, parked: true, backups: [{ path: INTRO }] });
        expect(parked(B, `${MODS}/OnlyB_P.pak`)).toBe('b pak');

        await unparkMod(ctx, (await record(B)) as ModRecord);
        expect(read(INTRO)).toBe('A movie');
        expect(await allOk()).toBe(true);
        await removeMod(ctx, A, 'uninstall');
        expect(read(INTRO)).toBe('B movie');
        expect(await allOk()).toBe(true);
        await removeMod(ctx, B, 'uninstall');
        await expectVanilla();
    });

    it("gives the game's original back when the mod over it leaves while it is off", async () => {
        await movieOverlap();
        await removeMod(ctx, B, 'disable');
        await removeMod(ctx, A, 'uninstall');
        expect(read(INTRO)).toBe('ORIGINAL');
        // B has its movie back among its parked files, and holds no original any more.
        expect(await record(B)).toMatchObject({ enabled: false, parked: true, backups: [] });
        expect(parked(B, INTRO)).toBe('B movie');

        await unparkMod(ctx, (await record(B)) as ModRecord);
        expect(read(INTRO)).toBe('B movie');
        expect(await allOk()).toBe(true);
        await removeMod(ctx, B, 'uninstall');
        await expectVanilla();
    });

    it('is uninstalled while off without stranding the original', async () => {
        await movieOverlap();
        await removeMod(ctx, B, 'disable');
        await removeMod(ctx, B, 'uninstall');
        expect(read(INTRO)).toBe('A movie');
        await removeMod(ctx, A, 'uninstall');
        await expectVanilla();
    });

    it('lets every mod be turned off for a vanilla launch and on again', async () => {
        await movieOverlap();
        const keys = await mods.disableAll(GAME_ID);
        expect(keys.sort()).toEqual([A, B]);
        expect(read(INTRO)).toBe('ORIGINAL');
        expect(await mods.counts(GAME_ID)).toEqual({ installed: 2, enabled: 0 });

        // Whatever order they are named in, the mod installed over the other goes back over it.
        await mods.enable(GAME_ID, [A, B]);
        expect(await mods.counts(GAME_ID)).toEqual({ installed: 2, enabled: 2 });
        expect(read(INTRO)).toBe('A movie');
        expect(await allOk()).toBe(true);
        await removeMod(ctx, A, 'uninstall');
        expect(read(INTRO)).toBe('B movie');
        await removeMod(ctx, B, 'uninstall');
        await expectVanilla();
    });

    it('can be updated, leaving the other mod its file', async () => {
        await movieOverlap();
        await install(B, { 'Intro.bk2': 'B movie 2', 'OnlyB_P.pak': 'b pak 2' });
        expect(read(INTRO)).toBe('A movie');
        expect(read(`${MODS}/OnlyB_P.pak`)).toBe('b pak 2');
        expect(await record(B)).toMatchObject({ enabled: true, backups: [{ path: INTRO }] });
        expect(await allOk()).toBe(true);
        await removeMod(ctx, B, 'uninstall');
        expect(read(INTRO)).toBe('A movie');
        await removeMod(ctx, A, 'uninstall');
        await expectVanilla();
    });

    it('can be updated over the other mod in turn, whichever of them leaves first', async () => {
        for (const first of [A, B]) {
            await movieOverlap();
            await install(B, { 'Intro.bk2': 'B movie 2', 'OnlyB_P.pak': 'b pak 2' }, true);
            expect(read(INTRO)).toBe('B movie 2');
            // One original, kept by the mod that is now underneath.
            expect((await record(B))?.backups).toMatchObject([{ path: INTRO, owner: { key: A } }]);
            expect((await record(A))?.backups.map((b) => b.owner)).toEqual([undefined]);
            expect(await allOk()).toBe(true);

            await removeMod(ctx, first, 'uninstall');
            expect(read(INTRO)).toBe(first === A ? 'B movie 2' : 'A movie');
            expect(await allOk()).toBe(true);
            await removeMod(ctx, first === A ? B : A, 'uninstall');
            await expectVanilla();
        }
    });
});

describe('uninstalling a mod that another mod was installed over', () => {
    it('keeps the original when the first attempt could not be saved', async () => {
        await movieOverlap();
        saves.failNext = 1;
        await expect(removeMod(ctx, B, 'uninstall')).rejects.toBeDefined();
        // The manifest still names A's copy of B's movie; the original has taken its place on disk.
        expect((await record(A))?.backups[0]?.owner?.key).toBe(B);

        await removeMod(ctx, B, 'uninstall');
        expect(read(INTRO)).toBe('A movie');
        await removeMod(ctx, A, 'uninstall');
        await expectVanilla();
    });

    it('keeps the original when the app died after the files were dealt with and before the save', async () => {
        await movieOverlap();
        const before = readFileSync(game(MANIFEST_FILE), 'utf8');
        await removeMod(ctx, B, 'uninstall');
        writeFileSync(game(MANIFEST_FILE), before);

        await removeMod(ctx, B, 'uninstall');
        await removeMod(ctx, A, 'uninstall');
        await expectVanilla();
    });

    it('passes on whose file was underneath it', async () => {
        await install(B, { 'Shared_P.pak': 'B shared' });
        await install(A, { 'Shared_P.pak': 'A shared' }, true);
        await install(C, { 'Shared_P.pak': 'C shared' }, true);
        await removeMod(ctx, A, 'uninstall');
        expect(read(SHARED)).toBe('C shared');
        await removeMod(ctx, C, 'uninstall');
        // B's file is back, and B's again.
        expect(read(SHARED)).toBe('B shared');
        expect(await paths(B)).toEqual([SHARED]);
        expect(await allOk()).toBe(true);
    });
});

describe("a copy of another mod's file, when the mod keeping it leaves the game", () => {
    it('goes back into the game when the manifest lost the record of its mod', async () => {
        await pakOverlap();
        // What reading a damaged manifest leaves: B's record is gone, its files are still in the game.
        const manifest = JSON.parse(readFileSync(game(MANIFEST_FILE), 'utf8')) as { mods: { key: string }[] };
        writeFileSync(game(MANIFEST_FILE), JSON.stringify({ ...manifest, mods: manifest.mods.filter((m) => m.key !== B) }));

        await removeMod(ctx, A, 'disable');
        expect(read(SHARED)).toBe('B shared');
        expect(read(`${MODS}/OnlyB_P.pak`)).toBe('b pak');
    });

    it('is listed with the parked files of its mod when the first attempt could not be saved', async () => {
        await pakOverlap();
        await removeMod(ctx, B, 'disable');
        expect(await paths(B)).toEqual([`${MODS}/OnlyB_P.pak`]);

        saves.failNext = 1;
        await expect(removeMod(ctx, A, 'disable')).rejects.toBeDefined();
        // Moved into B's folder already, and not in the manifest yet.
        expect(parked(B, SHARED)).toBe('B shared');
        expect(await paths(B)).toEqual([`${MODS}/OnlyB_P.pak`]);

        await removeMod(ctx, A, 'disable');
        expect(await paths(B)).toEqual([`${MODS}/OnlyB_P.pak`, SHARED].sort());
        expect(read(SHARED)).toBeNull();
        await unparkMod(ctx, (await record(B)) as ModRecord);
        expect(read(SHARED)).toBe('B shared');
        expect(await allOk()).toBe(true);
    });

    it("keeps the game's original apart from it when the first attempt could not be saved", async () => {
        await movieOverlap();
        await removeMod(ctx, B, 'disable');
        saves.failNext = 1;
        await expect(removeMod(ctx, A, 'uninstall')).rejects.toBeDefined();
        // The original is where A kept B's movie, and that is in B's folder: neither is taken for the other.
        await removeMod(ctx, A, 'uninstall');
        expect(read(INTRO)).toBe('ORIGINAL');
        expect(parked(B, INTRO)).toBe('B movie');
        expect(await paths(B)).toEqual([INTRO, `${MODS}/OnlyB_P.pak`].sort());
        await removeMod(ctx, B, 'uninstall');
        await expectVanilla();
    });

    it('goes to its mod, which is off, when an update no longer has that file', async () => {
        await pakOverlap();
        await removeMod(ctx, B, 'disable');
        await install(A, { 'OnlyA_P.pak': 'a pak 2' }, true);
        // Not back in the game as a file nobody tracks: with B's other files, in B's record.
        expect(read(SHARED)).toBeNull();
        expect(parked(B, SHARED)).toBe('B shared');
        expect(await paths(B)).toEqual([`${MODS}/OnlyB_P.pak`, SHARED].sort());

        await unparkMod(ctx, (await record(B)) as ModRecord);
        expect(read(SHARED)).toBe('B shared');
        expect(await allOk()).toBe(true);
    });
});
