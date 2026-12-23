/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/relocate.test.ts
*
* Tests that mods the app installed follow UE4SS to the mod folder of its other layout: files and
* records together, in a real game folder, also when the move is cut short at any step.
*
*/
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildZip } from '../archive/testing/zip-writer';
import type * as AtomicWrite from '../base/atomic-write';
import { nullLogger } from '../base/logger';
import { MANIFEST_FILE, MOD_BACKUP_DIR, MOD_JOURNAL_FILE } from '../game-files/app-files';
import { gameContextFor } from './context';
import type * as FsUtil from './fsutil';
import { installStaged, loadManifest, parkComplete, removeMod, stageArchive, unparkMod } from './installer';
import type { GameContext } from './placement';
import { relocateLoaderMods } from './relocate';
import { createFullModsService } from './service';
import type { ModRecord } from './store/manifest';
import { GAME_ID, createFakeEnv, placeFile } from './testing/fake-env';
import type { FakeEnv } from './testing/fake-env';
import { gamePaths } from './testing/game-paths';

/** Controls the file-system steps of the code under test (as in recovery.test.ts). Off unless a test arms it. */
const gate = vi.hoisted(() => ({
    armed: false,
    count: 0,
    /** The step (1-based) that never returns. 0: none. */
    hangAt: 0,
    onHang: null as null | (() => void),
    /** Steps that fail with an I/O error instead of running. */
    fail: null as null | ((kind: 'move' | 'unlink' | 'write', from: string, to: string) => boolean),
    step(kind: 'move' | 'unlink' | 'write', from: string, to = ''): Promise<void> | null {
        if (!this.armed) return null;
        this.count++;
        if (this.hangAt > 0 && this.count === this.hangAt) {
            this.onHang?.();
            return new Promise<void>(() => undefined);
        }
        if (this.fail?.(kind, from, to)) return Promise.reject(Object.assign(new Error('simulated I/O error'), { code: 'EIO' }));
        return null;
    },
}));

vi.mock('./fsutil', async (importOriginal) => {
    const real = await importOriginal<typeof FsUtil>();
    return {
        ...real,
        moveFile: async (from: string, to: string) => {
            await gate.step('move', from, to);
            return real.moveFile(from, to);
        },
        unlinkIfExists: async (path: string) => {
            await gate.step('unlink', path);
            return real.unlinkIfExists(path);
        },
    };
});
vi.mock('../base/atomic-write', async (importOriginal) => {
    const real = await importOriginal<typeof AtomicWrite>();
    return {
        ...real,
        writeFileAtomic: async (path: string, content: string | Uint8Array, options?: Parameters<typeof real.writeFileAtomic>[2]) => {
            await gate.step('write', path);
            return real.writeFileAtomic(path, content, options);
        },
    };
});

const BIN = 'Pal/Binaries/Win64';
const FLAT = `${BIN}/Mods`;
const NESTED = `${BIN}/ue4ss/Mods`;
/** Two mods, as their archives hold them (relative to the UE4SS mod folder). */
const MOD_A = { 'ModA/Scripts/main.lua': 'a main', 'ModA/enabled.txt': '' };
const MOD_B = { 'ModB/Scripts/main.lua': 'b main', 'ModB/dlls/main.dll': 'b dll' };
const KEY_A = 'local:moda';
const KEY_B = 'local:modb';

let env: FakeEnv;
let ctx: GameContext;
let problems: string[];

const game = (rel: string): string => join(env.gameRoot, ...rel.split('/'));
const read = (rel: string): string | null => (existsSync(game(rel)) ? readFileSync(game(rel), 'utf8') : null);
const park = (key: string, rel: string): string => join(env.gameRoot, MOD_BACKUP_DIR, 'disabled', key.replace(':', '-'), ...rel.split('/'));
const manifestText = (): string => readFileSync(game(MANIFEST_FILE), 'utf8');
const record = async (key: string): Promise<ModRecord> => {
    const found = (await loadManifest(ctx)).mods.find((m) => m.key === key);
    if (!found) throw new Error(`${key} is not in the manifest`);
    return found;
};
const paths = async (key: string): Promise<string[]> => (await record(key)).files.map((f) => f.path).sort();
const under = (folder: string, files: Record<string, string>): string[] => Object.keys(files).map((rel) => `${folder}/${rel}`).sort();

/** UE4SS as installed in one layout (and not in the other), and the game resolved again, as `games.resolve` does. */
function useLayout(layout: 'flat' | 'nested' | 'none'): void {
    for (const [name, rel] of [['flat', `${BIN}/UE4SS.dll`], ['nested', `${BIN}/ue4ss/UE4SS.dll`]] as const) {
        if (name === layout) {
            mkdirSync(dirname(game(rel)), { recursive: true });
            writeFileSync(game(rel), 'core');
        } else {
            rmSync(game(rel), { force: true });
        }
    }
    env.game.paths = gamePaths({ root: env.gameRoot });
    ctx = gameContextFor(env.game, nullLogger, { reportProblem: (_game, problem) => problems.push(problem) });
}

async function install(key: string, name: string, files: Record<string, string>): Promise<void> {
    const archive = join(env.dir, 'downloads', `${name}-${Math.random().toString(16).slice(2)}.zip`);
    await placeFile(archive, buildZip(Object.entries(files).map(([path, data]) => ({ name: path, data }))));
    const staged = await stageArchive({ archives: env.core.archives, tempDir: env.tempDir }, archive);
    try {
        await installStaged(ctx, staged, { key, source: 'local', name, version: '1', nexus: null, archive: null, pictureUrl: null, summary: null, requestedTarget: 'ue4ssMods' });
    } finally {
        await staged.cleanup();
    }
}

function disarm(): void {
    gate.armed = false;
    gate.hangAt = 0;
    gate.fail = null;
    gate.onHang = null;
}
function arm(options: { hangAt?: number; fail?: (typeof gate)['fail'] } = {}): Promise<'hung'> {
    gate.count = 0;
    gate.hangAt = options.hangAt ?? 0;
    gate.fail = options.fail ?? null;
    gate.armed = true;
    return new Promise((resolve) => {
        gate.onHang = () => resolve('hung');
    });
}

beforeEach(async () => {
    env = await createFakeEnv();
    problems = [];
    useLayout('flat');
});
afterEach(async () => {
    disarm();
    await env.cleanup();
});

describe('mods follow UE4SS to the mod folder of its other layout', () => {
    it('installs into the folder of the layout in use (the starting point of every test here)', async () => {
        await install(KEY_A, 'Mod A', MOD_A);
        expect(await paths(KEY_A)).toEqual(under(FLAT, MOD_A));
        expect(read(`${FLAT}/ModA/Scripts/main.lua`)).toBe('a main');
    });

    it('moves a mod that is on from the flat folder to the nested one, with its record', async () => {
        await install(KEY_A, 'Mod A', MOD_A);
        await install(KEY_B, 'Mod B', MOD_B);
        useLayout('nested');

        const result = await relocateLoaderMods(ctx);
        expect(result).toMatchObject({ changed: true, moved: 4, skipped: [] });
        for (const [rel, data] of Object.entries({ ...MOD_A, ...MOD_B })) {
            expect(read(`${NESTED}/${rel}`), rel).toBe(data);
            expect(read(`${FLAT}/${rel}`), rel).toBeNull();
        }
        expect(await paths(KEY_A)).toEqual(under(NESTED, MOD_A));
        expect(await paths(KEY_B)).toEqual(under(NESTED, MOD_B));
        // The folder they left is gone, and nothing else of the app's is left behind.
        expect(existsSync(game(FLAT))).toBe(false);
        expect(existsSync(game(MOD_JOURNAL_FILE))).toBe(false);
        expect(problems).toEqual([]);
        // The records are true: every file is where they say, as it was installed.
        const mods = createFullModsService(env.core);
        expect(await mods.verify(GAME_ID)).toMatchObject([{ ok: true }, { ok: true }]);
        // And uninstalling removes them from where they are now.
        await removeMod(ctx, KEY_A, 'uninstall');
        expect(existsSync(game(`${NESTED}/ModA`))).toBe(false);
        expect(read(`${NESTED}/ModB/dlls/main.dll`)).toBe('b dll');
    });

    it('moves a mod from the nested folder to the flat one', async () => {
        useLayout('nested');
        await install(KEY_A, 'Mod A', MOD_A);
        expect(await paths(KEY_A)).toEqual(under(NESTED, MOD_A));
        // UE4SS was put back beside the exe by hand; the player's own mod in the old folder is not the app's to move.
        await placeFile(game(`${NESTED}/Theirs/main.lua`), 'theirs');
        useLayout('flat');

        expect(await relocateLoaderMods(ctx)).toMatchObject({ changed: true, moved: 2, skipped: [] });
        for (const [rel, data] of Object.entries(MOD_A)) {
            expect(read(`${FLAT}/${rel}`), rel).toBe(data);
            expect(read(`${NESTED}/${rel}`), rel).toBeNull();
        }
        expect(await paths(KEY_A)).toEqual(under(FLAT, MOD_A));
        expect(existsSync(game(`${NESTED}/ModA`))).toBe(false);
        expect(read(`${NESTED}/Theirs/main.lua`)).toBe('theirs');
    });

    it('moves a parked mod inside its park folder, so turning it on puts it in the folder in use', async () => {
        await install(KEY_A, 'Mod A', MOD_A);
        await install(KEY_B, 'Mod B', MOD_B);
        await removeMod(ctx, KEY_A, 'disable');
        expect(readFileSync(park(KEY_A, `${FLAT}/ModA/Scripts/main.lua`), 'utf8')).toBe('a main');
        useLayout('nested');

        expect(await relocateLoaderMods(ctx)).toMatchObject({ changed: true, moved: 4, skipped: [] });
        const parked = await record(KEY_A);
        expect(parked).toMatchObject({ enabled: false, parked: true });
        expect(parked.files.map((f) => f.path).sort()).toEqual(under(NESTED, MOD_A));
        for (const [rel, data] of Object.entries(MOD_A)) {
            expect(readFileSync(park(KEY_A, `${NESTED}/${rel}`), 'utf8'), rel).toBe(data);
            expect(read(`${NESTED}/${rel}`), rel).toBeNull();
        }
        expect(existsSync(park(KEY_A, BIN + '/Mods'))).toBe(false);
        expect(await parkComplete(ctx, parked)).toBe(true);

        await unparkMod(ctx, parked);
        for (const [rel, data] of Object.entries(MOD_A)) expect(read(`${NESTED}/${rel}`), rel).toBe(data);
        expect(existsSync(game(FLAT))).toBe(false);
        expect(existsSync(game(MOD_BACKUP_DIR))).toBe(false);
        expect(await paths(KEY_A)).toEqual(under(NESTED, MOD_A));
    });

    it('rewrites the record of a mod that is off with no files kept', async () => {
        await install(KEY_A, 'Mod A', MOD_A);
        await removeMod(ctx, KEY_A, 'disable');
        // As an older version of the app left it: off, its files removed, to be installed again from its archive.
        const manifest = JSON.parse(manifestText()) as { mods: Record<string, unknown>[] };
        delete manifest.mods[0]?.['parked'];
        writeFileSync(game(MANIFEST_FILE), JSON.stringify(manifest));
        rmSync(game(MOD_BACKUP_DIR), { recursive: true });
        useLayout('nested');

        expect(await relocateLoaderMods(ctx)).toMatchObject({ changed: true, moved: 0, skipped: [] });
        expect(await paths(KEY_A)).toEqual(under(NESTED, MOD_A));
    });

    it('leaves a file whose new place holds a different file, keeps its record true, and finishes once the place is free', async () => {
        await install(KEY_A, 'Mod A', MOD_A);
        useLayout('nested');
        await placeFile(game(`${NESTED}/ModA/Scripts/main.lua`), 'something else');

        const first = await relocateLoaderMods(ctx);
        expect(first).toMatchObject({ changed: true, moved: 1 });
        expect(first.skipped).toMatchObject([{ key: KEY_A, name: 'Mod A', path: `${FLAT}/ModA/Scripts/main.lua` }]);
        // Neither file was touched, and the record names each file where it is.
        expect(read(`${FLAT}/ModA/Scripts/main.lua`)).toBe('a main');
        expect(read(`${NESTED}/ModA/Scripts/main.lua`)).toBe('something else');
        expect(read(`${NESTED}/ModA/enabled.txt`)).toBe('');
        expect(await paths(KEY_A)).toEqual([`${FLAT}/ModA/Scripts/main.lua`, `${NESTED}/ModA/enabled.txt`].sort());
        expect(problems).toHaveLength(1);
        expect(problems[0]).toContain('Mod A');
        expect(problems[0]).toContain(`${FLAT}/ModA/Scripts/main.lua`);
        const mods = createFullModsService(env.core);
        expect(await mods.verify(GAME_ID)).toMatchObject([{ ok: true }]);

        // Again with the file still in the way: nothing changes.
        const before = manifestText();
        expect(await relocateLoaderMods(ctx)).toMatchObject({ changed: false, moved: 0, skipped: [{ key: KEY_A }] });
        expect(manifestText()).toBe(before);

        rmSync(game(`${NESTED}/ModA/Scripts/main.lua`));
        expect(await relocateLoaderMods(ctx)).toMatchObject({ changed: true, moved: 1, skipped: [] });
        expect(read(`${NESTED}/ModA/Scripts/main.lua`)).toBe('a main');
        expect(await paths(KEY_A)).toEqual(under(NESTED, MOD_A));
        expect(existsSync(game(FLAT))).toBe(false);
    });

    it('leaves a file whose new place is another installed mod’s', async () => {
        await install(KEY_A, 'Mod A', MOD_A);
        useLayout('nested');
        // Installed after the update, into the folder in use, with a file of the same name.
        await install(KEY_B, 'Mod B', { 'ModA/enabled.txt': '', 'ModA/Scripts/other.lua': 'b other' });

        const result = await relocateLoaderMods(ctx);
        expect(result.skipped).toMatchObject([{ key: KEY_A, path: `${FLAT}/ModA/enabled.txt` }]);
        expect(await paths(KEY_A)).toEqual([`${FLAT}/ModA/enabled.txt`, `${NESTED}/ModA/Scripts/main.lua`].sort());
        expect(await paths(KEY_B)).toEqual([`${NESTED}/ModA/Scripts/other.lua`, `${NESTED}/ModA/enabled.txt`]);
        expect(read(`${FLAT}/ModA/enabled.txt`)).toBe('');
        expect(read(`${NESTED}/ModA/enabled.txt`)).toBe('');
    });

    it('takes the record to a file that is already at its new place, and removes the copy left behind', async () => {
        await install(KEY_A, 'Mod A', MOD_A);
        useLayout('nested');
        // Copied over by hand.
        await placeFile(game(`${NESTED}/ModA/Scripts/main.lua`), 'a main');

        expect(await relocateLoaderMods(ctx)).toMatchObject({ changed: true, moved: 1, skipped: [] });
        expect(read(`${NESTED}/ModA/Scripts/main.lua`)).toBe('a main');
        expect(await paths(KEY_A)).toEqual(under(NESTED, MOD_A));
        expect(existsSync(game(FLAT))).toBe(false);
    });

    it('takes the records to files the player already moved by hand, edited ones too', async () => {
        await install(KEY_A, 'Mod A', MOD_A);
        useLayout('nested');
        await placeFile(game(`${NESTED}/ModA/Scripts/main.lua`), 'a main, edited');
        await placeFile(game(`${NESTED}/ModA/enabled.txt`), '');
        rmSync(game(FLAT), { recursive: true });

        expect(await relocateLoaderMods(ctx)).toMatchObject({ changed: true, moved: 0, skipped: [] });
        expect(await paths(KEY_A)).toEqual(under(NESTED, MOD_A));
        // The edited file is reported as changed, and is not deleted with the mod (as at any other path).
        const mods = createFullModsService(env.core);
        expect(await mods.verify(GAME_ID)).toMatchObject([{ ok: false, modified: [`${NESTED}/ModA/Scripts/main.lua`], missing: [] }]);
        const { kept } = await removeMod(ctx, KEY_A, 'uninstall');
        expect(kept.map((k) => k.path)).toEqual([`${NESTED}/ModA/Scripts/main.lua`]);
        expect(read(`${NESTED}/ModA/Scripts/main.lua`)).toBe('a main, edited');
    });

    it('takes backups along: the original a mod replaced comes back at the new path', async () => {
        await placeFile(game(`${FLAT}/ModA/Scripts/main.lua`), 'ORIGINAL');
        await install(KEY_A, 'Mod A', MOD_A);
        const before = await record(KEY_A);
        expect(before.backups.map((b) => b.path)).toEqual([`${FLAT}/ModA/Scripts/main.lua`]);
        useLayout('nested');

        expect(await relocateLoaderMods(ctx)).toMatchObject({ changed: true, moved: 2, skipped: [] });
        const after = await record(KEY_A);
        expect(after.backups).toEqual([{ path: `${NESTED}/ModA/Scripts/main.lua`, backupPath: before.backups[0]?.backupPath }]);
        // The copy stays where the record says it is kept.
        expect(read(after.backups[0]?.backupPath ?? '')).toBe('ORIGINAL');
        expect(read(`${NESTED}/ModA/Scripts/main.lua`)).toBe('a main');

        await removeMod(ctx, KEY_A, 'uninstall');
        expect(read(`${NESTED}/ModA/Scripts/main.lua`)).toBe('ORIGINAL');
        expect(read(`${NESTED}/ModA/enabled.txt`)).toBeNull();
        expect(existsSync(game(MOD_BACKUP_DIR))).toBe(false);
        expect(existsSync(game(FLAT))).toBe(false);
    });

    it('keeps a backup with its file when the file could not be moved', async () => {
        await placeFile(game(`${FLAT}/ModA/Scripts/main.lua`), 'ORIGINAL');
        await install(KEY_A, 'Mod A', MOD_A);
        useLayout('nested');
        await placeFile(game(`${NESTED}/ModA/Scripts/main.lua`), 'something else');

        await relocateLoaderMods(ctx);
        expect((await record(KEY_A)).backups.map((b) => b.path)).toEqual([`${FLAT}/ModA/Scripts/main.lua`]);
        await removeMod(ctx, KEY_A, 'uninstall');
        expect(read(`${FLAT}/ModA/Scripts/main.lua`)).toBe('ORIGINAL');
        expect(read(`${NESTED}/ModA/Scripts/main.lua`)).toBe('something else');
    });

    it('does nothing the second time', async () => {
        await install(KEY_A, 'Mod A', MOD_A);
        await install(KEY_B, 'Mod B', MOD_B);
        await removeMod(ctx, KEY_B, 'disable');
        useLayout('nested');
        expect((await relocateLoaderMods(ctx)).changed).toBe(true);
        const saved = manifestText();

        void arm();
        expect(await relocateLoaderMods(ctx)).toEqual({ changed: false, moved: 0, skipped: [] });
        // Not one file moved, removed or written.
        expect(gate.count).toBe(0);
        disarm();
        expect(manifestText()).toBe(saved);
        for (const [rel, data] of Object.entries(MOD_A)) expect(read(`${NESTED}/${rel}`), rel).toBe(data);
        for (const [rel, data] of Object.entries(MOD_B)) expect(readFileSync(park(KEY_B, `${NESTED}/${rel}`), 'utf8'), rel).toBe(data);
    });

    it('does nothing when the records already name the folder in use', async () => {
        await install(KEY_A, 'Mod A', MOD_A);
        const saved = manifestText();
        void arm();
        expect(await relocateLoaderMods(ctx)).toEqual({ changed: false, moved: 0, skipped: [] });
        expect(gate.count).toBe(0);
        disarm();
        expect(manifestText()).toBe(saved);
        expect(read(`${FLAT}/ModA/Scripts/main.lua`)).toBe('a main');
    });

    it('does nothing when UE4SS is not installed: there is no layout to go by', async () => {
        await install(KEY_A, 'Mod A', MOD_A);
        // Uninstalled, with a settings file left in the nested folder: the game's paths then name that folder.
        useLayout('none');
        await placeFile(game(`${BIN}/ue4ss/UE4SS-settings.ini`), '[General]\n');
        useLayout('none');
        expect(ctx.layout.dirs.ue4ssMods).toBe(NESTED);
        const saved = manifestText();

        expect(await relocateLoaderMods(ctx)).toEqual({ changed: false, moved: 0, skipped: [] });
        expect(manifestText()).toBe(saved);
        expect(read(`${FLAT}/ModA/Scripts/main.lua`)).toBe('a main');
    });

    it('waits while a mod operation is unfinished', async () => {
        await install(KEY_A, 'Mod A', MOD_A);
        useLayout('nested');
        writeFileSync(game(MOD_JOURNAL_FILE), 'held by something');
        expect(await relocateLoaderMods(ctx)).toEqual({ changed: false, moved: 0, skipped: [] });
        expect(read(`${FLAT}/ModA/Scripts/main.lua`)).toBe('a main');
    });
});

describe('mods imported from the old app (no size or hash recorded)', () => {
    /** The old app's config naming Mod A's files under `Mods/`, and no manifest yet. */
    function oldAppConfig(): void {
        const entries = ['Mods/', 'Mods/ModA/', 'Mods/ModA/Scripts/', ...Object.keys(MOD_A).map((rel) => `Mods/${rel}`)];
        writeFileSync(game('palhub.config.json'), JSON.stringify({ local_mods: { ModA: { version: '1', entries } } }));
    }

    it('are recorded in the folder their files are in, and moved from there to the folder in use', async () => {
        for (const [rel, data] of Object.entries(MOD_A)) await placeFile(game(`${FLAT}/${rel}`), data);
        oldAppConfig();
        // UE4SS was updated to the nested layout before this app first looked at the game.
        useLayout('nested');
        expect(await paths(KEY_A)).toEqual(under(FLAT, MOD_A));

        expect(await relocateLoaderMods(ctx)).toMatchObject({ changed: true, moved: 2, skipped: [] });
        expect(await paths(KEY_A)).toEqual(under(NESTED, MOD_A));
        expect(read(`${NESTED}/ModA/Scripts/main.lua`)).toBe('a main');
        expect(existsSync(game(FLAT))).toBe(false);
    });

    it('are recorded in the folder in use when their files are there', async () => {
        useLayout('nested');
        for (const [rel, data] of Object.entries(MOD_A)) await placeFile(game(`${NESTED}/${rel}`), data);
        oldAppConfig();
        expect(await paths(KEY_A)).toEqual(under(NESTED, MOD_A));
        expect(await relocateLoaderMods(ctx)).toMatchObject({ changed: false, moved: 0, skipped: [] });
    });

    it('keep their record where it is when the file is gone and something else is at the new path', async () => {
        for (const [rel, data] of Object.entries(MOD_A)) await placeFile(game(`${FLAT}/${rel}`), data);
        oldAppConfig();
        writeFileSync(game(MANIFEST_FILE), JSON.stringify(await loadManifest(ctx)));
        // One of its files has since gone from the old folder, and the folder in use holds a file of
        // that name that nothing says is this mod's.
        rmSync(game(`${FLAT}/ModA/Scripts/main.lua`));
        useLayout('nested');
        await placeFile(game(`${NESTED}/ModA/Scripts/main.lua`), "the player's own");

        const result = await relocateLoaderMods(ctx);
        expect(result.skipped).toMatchObject([{ key: KEY_A, path: `${FLAT}/ModA/Scripts/main.lua` }]);
        expect(await paths(KEY_A)).toEqual([`${FLAT}/ModA/Scripts/main.lua`, `${NESTED}/ModA/enabled.txt`].sort());
        expect(problems).toHaveLength(1);

        // Uninstalling the mod does not take the file it never recorded.
        await removeMod(ctx, KEY_A, 'uninstall');
        expect(read(`${NESTED}/ModA/Scripts/main.lua`)).toBe("the player's own");
        expect(read(`${NESTED}/ModA/enabled.txt`)).toBeNull();
    });

    it('have their record moved when the file is gone and nothing is at the new path', async () => {
        for (const [rel, data] of Object.entries(MOD_A)) await placeFile(game(`${FLAT}/${rel}`), data);
        oldAppConfig();
        writeFileSync(game(MANIFEST_FILE), JSON.stringify(await loadManifest(ctx)));
        rmSync(game(`${FLAT}/ModA/Scripts/main.lua`));
        useLayout('nested');

        expect(await relocateLoaderMods(ctx)).toMatchObject({ changed: true, moved: 1, skipped: [] });
        expect(await paths(KEY_A)).toEqual(under(NESTED, MOD_A));
    });
});

describe('a move to the other folder that is cut short', () => {
    /** Every file of both mods is in exactly one of its two places (the game's folders, or the park folder for the mod that is off). */
    function expectNothingLost(): void {
        for (const [rel, data] of Object.entries(MOD_A)) {
            const found = [read(`${FLAT}/${rel}`), read(`${NESTED}/${rel}`)].filter((content) => content !== null);
            expect(found, rel).toEqual([data]);
        }
        for (const [rel, data] of Object.entries(MOD_B)) {
            const found = [park(KEY_B, `${FLAT}/${rel}`), park(KEY_B, `${NESTED}/${rel}`)].filter((path) => existsSync(path)).map((path) => readFileSync(path, 'utf8'));
            expect(found, rel).toEqual([data]);
        }
    }

    async function expectSettled(): Promise<void> {
        for (const [rel, data] of Object.entries(MOD_A)) expect(read(`${NESTED}/${rel}`), rel).toBe(data);
        for (const [rel, data] of Object.entries(MOD_B)) expect(readFileSync(park(KEY_B, `${NESTED}/${rel}`), 'utf8'), rel).toBe(data);
        expectNothingLost();
        expect(await paths(KEY_A)).toEqual(under(NESTED, MOD_A));
        expect(await paths(KEY_B)).toEqual(under(NESTED, MOD_B));
        expect(await parkComplete(ctx, await record(KEY_B))).toBe(true);
    }

    async function prepare(): Promise<void> {
        useLayout('flat');
        await install(KEY_A, 'Mod A', MOD_A);
        await install(KEY_B, 'Mod B', MOD_B);
        await removeMod(ctx, KEY_B, 'disable');
        useLayout('nested');
    }

    it('is finished by the next run, whichever step it was cut at', async () => {
        let steps = 0;
        for (let hangAt = 1; ; hangAt++) {
            if (hangAt > 1) {
                await env.cleanup();
                env = await createFakeEnv();
            }
            await prepare();
            const hung = arm({ hangAt });
            const outcome = await Promise.race([hung, relocateLoaderMods(ctx).then(() => 'done' as const)]);
            disarm();
            if (outcome === 'done') {
                await expectSettled();
                break;
            }
            steps = hangAt;
            // Killed here: no file is lost, and the manifest is the old one or the new one, whole.
            expectNothingLost();
            JSON.parse(manifestText());
            // The next look at the game (a restart, then any mod operation).
            const second = await relocateLoaderMods(ctx);
            expect(second.skipped, `cut at step ${hangAt}`).toEqual([]);
            await expectSettled();
            // Folders the mods left are gone whenever the second run had anything to do.
            if (second.changed) expect(existsSync(game(FLAT)), `cut at step ${hangAt}`).toBe(false);
            expect(await relocateLoaderMods(ctx)).toEqual({ changed: false, moved: 0, skipped: [] });
        }
        // Four file moves and the manifest.
        expect(steps).toBe(5);
    }, 60_000);

    it('stops the mod operation when the manifest cannot be saved, and puts the records right on the next run', async () => {
        await prepare();
        const before = manifestText();
        void arm({ fail: (kind, path) => kind === 'write' && path.endsWith(MANIFEST_FILE) });
        await expect(relocateLoaderMods(ctx)).rejects.toMatchObject({ code: 'IO' });
        disarm();
        expect(manifestText()).toBe(before);
        expectNothingLost();

        expect(await relocateLoaderMods(ctx)).toMatchObject({ changed: true, moved: 0, skipped: [] });
        await expectSettled();
    });

    it('leaves a file that cannot be moved where its record says, and moves it on the next run', async () => {
        await prepare();
        void arm({ fail: (kind, from) => kind === 'move' && from.endsWith('enabled.txt') });
        const first = await relocateLoaderMods(ctx);
        disarm();
        expect(first).toMatchObject({ changed: true, moved: 3 });
        expect(first.skipped).toMatchObject([{ key: KEY_A, path: `${FLAT}/ModA/enabled.txt` }]);
        expect(await paths(KEY_A)).toEqual([`${FLAT}/ModA/enabled.txt`, `${NESTED}/ModA/Scripts/main.lua`].sort());
        expectNothingLost();

        expect(await relocateLoaderMods(ctx)).toMatchObject({ changed: true, moved: 1, skipped: [] });
        await expectSettled();
    });
});

describe('through the mods service', () => {
    it('moves the mods before a mod operation on the game, and says the mods changed', async () => {
        await install(KEY_A, 'Mod A', MOD_A);
        await install(KEY_B, 'Mod B', MOD_B);
        useLayout('nested');
        const mods = createFullModsService(env.core);
        env.events.length = 0;

        // Turning one off parks it from where it now is.
        await mods.setEnabled(GAME_ID, KEY_B, false);
        expect(env.events).toContainEqual({ event: 'mods.changed', payload: { gameId: GAME_ID } });
        expect(await paths(KEY_A)).toEqual(under(NESTED, MOD_A));
        expect(read(`${NESTED}/ModA/Scripts/main.lua`)).toBe('a main');
        expect(await paths(KEY_B)).toEqual(under(NESTED, MOD_B));
        expect(readFileSync(park(KEY_B, `${NESTED}/ModB/dlls/main.dll`), 'utf8')).toBe('b dll');
        expect(existsSync(game(FLAT))).toBe(false);
    });

    it('moves the mods when the list is merely read (after UE4SS was updated, by the app or by hand)', async () => {
        await install(KEY_A, 'Mod A', MOD_A);
        useLayout('nested');
        const mods = createFullModsService(env.core);
        env.events.length = 0;

        // What the games refresh after a loader install asks for.
        expect(await mods.counts(GAME_ID)).toEqual({ installed: 1, enabled: 1 });
        await vi.waitFor(() => expect(env.events).toContainEqual({ event: 'mods.changed', payload: { gameId: GAME_ID } }));
        expect(read(`${NESTED}/ModA/Scripts/main.lua`)).toBe('a main');
        expect((await mods.list(GAME_ID))[0]?.files.sort()).toEqual(under(NESTED, MOD_A));
        expect(existsSync(game(FLAT))).toBe(false);
    });

    it('does not keep trying from reads when a file is in the way', async () => {
        await install(KEY_A, 'Mod A', MOD_A);
        useLayout('nested');
        await placeFile(game(`${NESTED}/ModA/enabled.txt`), 'in the way');
        const mods = createFullModsService(env.core);
        env.events.length = 0;

        await mods.list(GAME_ID);
        await vi.waitFor(() => expect(env.events.filter((e) => e.event === 'mods.changed')).toHaveLength(1));
        // The one file that could move has; the other is where its record says.
        expect(read(`${NESTED}/ModA/Scripts/main.lua`)).toBe('a main');
        expect(read(`${FLAT}/ModA/enabled.txt`)).toBe('');
        await mods.list(GAME_ID);
        await mods.counts(GAME_ID);
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(env.events.filter((e) => e.event === 'mods.changed')).toHaveLength(1);
    });
});
