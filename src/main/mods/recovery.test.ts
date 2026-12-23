/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/recovery.test.ts
*
* Tests that a mod operation which fails, is cancelled or is cut short at any step never loses a
* file and leaves the manifest describing what is on disk.
*
* A "kill" is simulated by making one file-system step of the operation never return: everything
* before it has happened on disk, nothing after it has. A fresh look at the game folder (recovery,
* or a retry) must then end in a consistent state.
*
*/
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import type * as FsPromises from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildZip } from '../archive/testing/zip-writer';
import type { ZipEntrySpec } from '../archive/testing/zip-writer';
import type * as AtomicWrite from '../base/atomic-write';
import { nullLogger } from '../base/logger';
import { MANIFEST_FILE, MOD_BACKUP_DIR, MOD_JOURNAL_FILE } from '../game-files/app-files';
import { gameContextFor } from './context';
import type * as FsUtil from './fsutil';
import { installStaged, loadManifest, removeMod, stageArchive, unparkMod } from './installer';
import type { ModMetadata } from './installer';
import { recoverJournal, sweepStashes } from './journal';
import type { GameContext } from './placement';
import type { ModRecord } from './store/manifest';
import { createFullModsService } from './service';
import { GAME_ID, createFakeEnv, placeFile } from './testing/fake-env';
import type { FakeEnv } from './testing/fake-env';

/** Controls the file-system steps of the code under test. Off unless a test arms it. */
const gate = vi.hoisted(() => ({
    armed: false,
    count: 0,
    /** The step (1-based) that never returns. 0: none. */
    hangAt: 0,
    onHang: null as null | (() => void),
    /** Steps that fail with an I/O error instead of running. */
    fail: null as null | ((kind: 'move' | 'unlink' | 'write' | 'rm', from: string, to: string) => boolean),
    step(kind: 'move' | 'unlink' | 'write' | 'rm', from: string, to = ''): Promise<void> | null {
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
vi.mock('node:fs/promises', async (importOriginal) => {
    const real = await importOriginal<typeof FsPromises>();
    const rm: typeof real.rm = async (path, options) => {
        await gate.step('rm', String(path));
        return real.rm(path, options);
    };
    return { ...real, rm, default: { ...real, rm } };
});

const KEY = 'local:recov';
const INTRO = 'Pal/Content/Movies/Intro.bk2';
const MODS = 'Pal/Content/Paks/~mods';
/** What each version puts in the game. Both replace the game's own Intro.bk2. */
const VERSIONS: Record<string, Record<string, string>> = {
    '1': { [INTRO]: 'v1 movie', [`${MODS}/A_P.pak`]: 'v1 a', [`${MODS}/B_P.pak`]: 'v1 b' },
    '2': { [INTRO]: 'v2 movie', [`${MODS}/B_P.pak`]: 'v2 b', [`${MODS}/C_P.pak`]: 'v2 c' },
};
const ALL_PATHS = [...new Set(Object.values(VERSIONS).flatMap((files) => Object.keys(files)))];

let env: FakeEnv;
let ctx: GameContext;

beforeEach(async () => {
    env = await createFakeEnv();
    ctx = gameContextFor(env.game, nullLogger);
    await placeFile(game(INTRO), 'ORIGINAL');
});
afterEach(async () => {
    disarm();
    await env.cleanup();
});

const game = (rel: string): string => join(env.gameRoot, ...rel.split('/'));
const read = (rel: string): string | null => (existsSync(game(rel)) ? readFileSync(game(rel), 'utf8') : null);
const parkPath = (rel: string): string => join(env.gameRoot, MOD_BACKUP_DIR, 'disabled', 'local-recov', ...rel.split('/'));
const journalExists = (): boolean => existsSync(join(env.gameRoot, MOD_JOURNAL_FILE));
const stashes = (): string[] => (existsSync(game(MOD_BACKUP_DIR)) ? readdirSync(game(MOD_BACKUP_DIR)).filter((name) => name.startsWith('.stash-')) : []);
const record = async (): Promise<ModRecord | null> => (await loadManifest(ctx)).mods.find((m) => m.key === KEY) ?? null;

function arm(options: { hangAt?: number; fail?: (typeof gate)['fail'] } = {}): Promise<'hung'> {
    gate.count = 0;
    gate.hangAt = options.hangAt ?? 0;
    gate.fail = options.fail ?? null;
    gate.armed = true;
    return new Promise((resolve) => {
        gate.onHang = () => resolve('hung');
    });
}
function disarm(): void {
    gate.armed = false;
    gate.hangAt = 0;
    gate.fail = null;
    gate.onHang = null;
}

const meta = (version: string): ModMetadata => ({ key: KEY, source: 'local', name: 'Recov', version, nexus: null, archive: null, pictureUrl: null, summary: null, requestedTarget: 'auto' });

async function stage(version: string) {
    const entries: ZipEntrySpec[] = Object.entries(VERSIONS[version] ?? {}).map(([path, data]) => ({ name: path.split('/').pop() ?? path, data }));
    const archive = join(env.dir, 'downloads', `recov-${version}-${Math.random().toString(16).slice(2)}.zip`);
    await placeFile(archive, buildZip(entries));
    return stageArchive({ archives: env.core.archives, tempDir: env.tempDir }, archive);
}

async function install(version: string): Promise<void> {
    const staged = await stage(version);
    try {
        await installStaged(ctx, staged, meta(version));
    } finally {
        await staged.cleanup();
    }
}

/** What a restart does before the first operation on the game. */
async function restart(): Promise<void> {
    disarm();
    await recoverJournal(ctx);
    await sweepStashes(ctx);
}

/**
 * Runs `operation` with step `hangAt` never returning. Returns false when the operation finished
 * before reaching that step (there are no more steps to cut it at).
 */
async function killAt(hangAt: number, operation: () => Promise<unknown>): Promise<boolean> {
    const hung = arm({ hangAt });
    const outcome = await Promise.race([hung, operation().then(() => 'done' as const)]);
    disarm();
    return outcome === 'hung';
}

/**
 * The game folder, the park folder and the manifest agree, and nothing is left over: the mod is not
 * installed, installed as exactly one version, or parked as exactly one version. Returns which.
 */
async function expectConsistent(): Promise<string> {
    expect(journalExists(), 'journal left behind').toBe(false);
    expect(stashes(), 'stash left behind').toEqual([]);
    const current = await record();
    if (!current) {
        for (const path of ALL_PATHS) expect(read(path), path).toBe(path === INTRO ? 'ORIGINAL' : null);
        expect(existsSync(game(MOD_BACKUP_DIR))).toBe(false);
        return 'none';
    }
    const files = VERSIONS[current.version] ?? {};
    expect(current.files.map((f) => f.path).sort()).toEqual(Object.keys(files).sort());
    if (current.enabled) {
        for (const path of ALL_PATHS) expect(read(path), path).toBe(files[path] ?? null);
        // The game's own movie is waiting in the backup the record names.
        expect(current.backups.map((b) => b.path)).toEqual([INTRO]);
        expect(read(current.backups[0]?.backupPath ?? '')).toBe('ORIGINAL');
        expect(existsSync(parkPath(''))).toBe(false);
        return `on:${current.version}`;
    }
    expect(current.parked).toBe(true);
    for (const path of ALL_PATHS) expect(read(path), path).toBe(path === INTRO ? 'ORIGINAL' : null);
    for (const [path, data] of Object.entries(files)) expect(readFileSync(parkPath(path), 'utf8'), path).toBe(data);
    return `parked:${current.version}`;
}

/** Uninstalling from any consistent state gives the game back exactly as it was. */
async function expectCleanUninstall(): Promise<void> {
    await removeMod(ctx, KEY, 'uninstall');
    for (const path of ALL_PATHS) expect(read(path), path).toBe(path === INTRO ? 'ORIGINAL' : null);
    expect(existsSync(game(MOD_BACKUP_DIR))).toBe(false);
    expect(await record()).toBeNull();
}

/** Cuts `operation` at every step in turn, each time from a fresh copy of the state `prepare` makes. */
async function killAtEveryStep(prepare: () => Promise<void>, operation: () => Promise<unknown>, check: (state: string, hangAt: number) => Promise<void>): Promise<number> {
    for (let hangAt = 1; ; hangAt++) {
        if (hangAt > 1) {
            await env.cleanup();
            env = await createFakeEnv();
            ctx = gameContextFor(env.game, nullLogger);
            await placeFile(game(INTRO), 'ORIGINAL');
        }
        await prepare();
        if (!(await killAt(hangAt, operation))) {
            await check(await expectConsistent(), hangAt);
            return hangAt - 1;
        }
        await restart();
        await check(await expectConsistent(), hangAt);
    }
}

describe('a failed or cancelled operation moves files back instead of deleting them', () => {
    it('cancelling a re-enable part-way leaves the mod parked with every file', async () => {
        await install('1');
        await removeMod(ctx, KEY, 'disable');
        expect(await expectConsistent()).toBe('parked:1');
        const abort = new AbortController();
        const parked = await record();
        await expect(unparkMod(ctx, parked as ModRecord, { signal: abort.signal, onProgress: () => abort.abort() })).rejects.toMatchObject({ code: 'CANCELLED' });
        expect(await expectConsistent()).toBe('parked:1');
        // Still good to turn on, without its archive.
        await unparkMod(ctx, (await record()) as ModRecord);
        expect(await expectConsistent()).toBe('on:1');
        await expectCleanUninstall();
    });

    it('a re-enable whose manifest cannot be saved leaves the mod parked with every file', async () => {
        await install('1');
        await removeMod(ctx, KEY, 'disable');
        const parked = (await record()) as ModRecord;
        void arm({ fail: (kind, path) => kind === 'write' && path.endsWith(MANIFEST_FILE) });
        await expect(unparkMod(ctx, parked)).rejects.toMatchObject({ code: 'IO' });
        disarm();
        expect(await expectConsistent()).toBe('parked:1');
        await expectCleanUninstall();
    });

    it('a re-enable that fails on one file moves the ones already placed back', async () => {
        await install('1');
        await removeMod(ctx, KEY, 'disable');
        const parked = (await record()) as ModRecord;
        void arm({ fail: (kind, from, to) => kind === 'move' && from.includes('disabled') && to.endsWith('B_P.pak') });
        await expect(unparkMod(ctx, parked)).rejects.toMatchObject({ code: 'IO' });
        disarm();
        expect(await expectConsistent()).toBe('parked:1');
    });

    it('keeps the previous version in its stash when it cannot be put back, and puts it back on the next operation', async () => {
        await install('1');
        const staged = await stage('2');
        let restores = 0;
        void arm({
            fail: (kind, from, to) => {
                if (kind !== 'move') return false;
                // The new version fails on its last file; putting the old one back then fails on its second.
                if (to.endsWith('C_P.pak')) return true;
                return from.includes('.stash-') && ++restores === 2;
            },
        });
        await expect(installStaged(ctx, staged, meta('2'))).rejects.toMatchObject({ code: 'IO' });
        disarm();
        await staged.cleanup();

        // Every file of the old version is in the game or in the stash, and the record lists the ones in the game.
        const [stash] = stashes();
        expect(stash).toBeDefined();
        const after = (await record()) as ModRecord;
        const listed = new Set(after.files.map((f) => f.path));
        for (const [path, data] of Object.entries(VERSIONS['1'] ?? {})) {
            const inGame = read(path) === data;
            const inStash = existsSync(join(game(MOD_BACKUP_DIR), stash ?? '', ...path.split('/'))) && readFileSync(join(game(MOD_BACKUP_DIR), stash ?? '', ...path.split('/')), 'utf8') === data;
            expect(inGame || inStash, `${path} is lost`).toBe(true);
            expect(listed.has(path), `${path} in the record`).toBe(inGame);
        }
        expect(read(`${MODS}/C_P.pak`)).toBeNull();
        expect(journalExists()).toBe(true);

        // The next operation on the game (through the service, under its lock) puts it back first.
        const mods = createFullModsService(env.core);
        expect(await mods.verify(GAME_ID)).toMatchObject([{ modKey: KEY, ok: true }]);
        expect(await expectConsistent()).toBe('on:1');
        await expectCleanUninstall();
    });

    it('a disable that cannot move one file, nor put the others back, keeps them parked until the next operation', async () => {
        await install('1');
        void arm({ fail: (kind, from, to) => kind === 'move' && (from.endsWith('B_P.pak') || (from.includes('disabled') && to.endsWith('A_P.pak'))) });
        await expect(removeMod(ctx, KEY, 'disable')).rejects.toMatchObject({ code: 'IO' });
        disarm();
        for (const [path, data] of Object.entries(VERSIONS['1'] ?? {})) {
            const inPark = existsSync(parkPath(path)) && readFileSync(parkPath(path), 'utf8') === data;
            expect(read(path) === data || inPark, `${path} is lost`).toBe(true);
        }
        expect(journalExists()).toBe(true);
        await restart();
        expect(await expectConsistent()).toBe('on:1');
        await expectCleanUninstall();
    });
});

describe('an operation cut short at any step', () => {
    it('a first install is undone or complete', async () => {
        const seen = new Set<string>();
        const steps = await killAtEveryStep(
            async () => undefined,
            async () => installStaged(ctx, await stage('1'), meta('1')),
            async (state) => {
                seen.add(state);
                expect(['none', 'on:1']).toContain(state);
            },
        );
        expect(steps).toBeGreaterThanOrEqual(5);
        expect(seen).toEqual(new Set(['none', 'on:1']));
    }, 60_000);

    it('an update over an installed version ends as the old version or the new one, and can be retried', async () => {
        const seen = new Set<string>();
        const steps = await killAtEveryStep(
            () => install('1'),
            async () => installStaged(ctx, await stage('2'), meta('2')),
            async (state) => {
                seen.add(state);
                expect(['on:1', 'on:2']).toContain(state);
                await install('2');
                expect(await expectConsistent()).toBe('on:2');
                await expectCleanUninstall();
            },
        );
        expect(steps).toBeGreaterThanOrEqual(10);
        expect(seen).toEqual(new Set(['on:1', 'on:2']));
    }, 120_000);

    it('a reinstall of the same version ends installed', async () => {
        await killAtEveryStep(
            () => install('1'),
            async () => installStaged(ctx, await stage('1'), meta('1')),
            async (state) => {
                expect(state).toBe('on:1');
                await expectCleanUninstall();
            },
        );
    }, 120_000);

    it('a disable ends enabled or parked, and can be retried', async () => {
        const seen = new Set<string>();
        const steps = await killAtEveryStep(
            () => install('1'),
            () => removeMod(ctx, KEY, 'disable'),
            async (state) => {
                seen.add(state);
                expect(['on:1', 'parked:1']).toContain(state);
                if (state === 'on:1') await removeMod(ctx, KEY, 'disable');
                expect(await expectConsistent()).toBe('parked:1');
                await unparkMod(ctx, (await record()) as ModRecord);
                expect(await expectConsistent()).toBe('on:1');
                await expectCleanUninstall();
            },
        );
        expect(steps).toBeGreaterThanOrEqual(5);
        expect(seen).toEqual(new Set(['on:1', 'parked:1']));
    }, 60_000);

    it('a re-enable ends parked or enabled', async () => {
        const seen = new Set<string>();
        await killAtEveryStep(
            async () => {
                await install('1');
                await removeMod(ctx, KEY, 'disable');
            },
            async () => unparkMod(ctx, (await record()) as ModRecord),
            async (state) => {
                seen.add(state);
                expect(['on:1', 'parked:1']).toContain(state);
                await expectCleanUninstall();
            },
        );
        expect(seen).toEqual(new Set(['on:1', 'parked:1']));
    }, 60_000);

    it('retrying a disable that was cut short, with no journal, parks every file instead of discarding the parked ones', async () => {
        // The state a version of the app from before the journal leaves behind.
        for (let hangAt = 1; hangAt <= 4; hangAt++) {
            await install('1');
            // Step 1 is the journal write: cut after it, while the files are being moved.
            const cut = await killAt(hangAt + 1, () => removeMod(ctx, KEY, 'disable'));
            expect(cut).toBe(true);
            rmSync(join(env.gameRoot, MOD_JOURNAL_FILE), { force: true });
            expect((await record())?.enabled).toBe(true);
            await removeMod(ctx, KEY, 'disable');
            expect(await expectConsistent()).toBe('parked:1');
            await unparkMod(ctx, (await record()) as ModRecord);
            expect(await expectConsistent()).toBe('on:1');
            await expectCleanUninstall();
        }
    }, 60_000);

    it('moves a file a mod needs back out of a stash folder that has no journal, and removes the folder', async () => {
        await install('1');
        const stash = join(game(MOD_BACKUP_DIR), '.stash-0123456789ab');
        await placeFile(join(stash, ...`${MODS}/A_P.pak`.split('/')), 'v1 a');
        await placeFile(join(stash, ...`${MODS}/Old_P.pak`.split('/')), 'replaced long ago');
        rmSync(game(`${MODS}/A_P.pak`));
        await restart();
        expect(await expectConsistent()).toBe('on:1');
    });
});

/** Starts over with an untouched game folder. */
async function freshGame(): Promise<void> {
    await env.cleanup();
    env = await createFakeEnv();
    ctx = gameContextFor(env.game, nullLogger);
    await placeFile(game(INTRO), 'ORIGINAL');
}

/** A scanner or sync tool holds the journal: it cannot be removed. */
const journalHeld = (): Promise<'hung'> => arm({ fail: (kind, path) => kind === 'unlink' && path.endsWith(MOD_JOURNAL_FILE) });

const stashPath = (rel: string): string => join(game(MOD_BACKUP_DIR), stashes()[0] ?? 'no-stash', ...rel.split('/'));
const versionWhole = (version: string): boolean => Object.entries(VERSIONS[version] ?? {}).every(([path, data]) => read(path) === data);

describe('a journal that cannot be removed', () => {
    it('does not undo an update that was saved', async () => {
        await install('1');
        void journalHeld();
        await install('2');
        disarm();
        // Saved and in place; only the journal is left over.
        expect(journalExists()).toBe(true);
        expect((await record())?.version).toBe('2');
        expect(versionWhole('2')).toBe(true);
        expect(stashes()).toEqual([]);
        // The next look at the game sees a finished operation and touches no file.
        await restart();
        expect(await expectConsistent()).toBe('on:2');
        await expectCleanUninstall();
    });

    it('does not fail a disable or a re-enable that was saved', async () => {
        await install('1');
        void journalHeld();
        await removeMod(ctx, KEY, 'disable');
        disarm();
        await restart();
        expect(await expectConsistent()).toBe('parked:1');
        void journalHeld();
        await unparkMod(ctx, (await record()) as ModRecord);
        disarm();
        expect(journalExists()).toBe(true);
        await restart();
        expect(await expectConsistent()).toBe('on:1');
        await expectCleanUninstall();
    });

    it('is settled again and again without removing the files that were put back', async () => {
        await install('1');
        // A reinstall of the same version (the files put back are byte for byte the ones being placed)
        // fails on one file, and the journal outlives the rollback.
        const staged = await stage('1');
        void arm({ fail: (kind, from, to) => (kind === 'unlink' && from.endsWith(MOD_JOURNAL_FILE)) || (kind === 'move' && from.includes('stage-') && to.endsWith('B_P.pak')) });
        await expect(installStaged(ctx, staged, meta('1'))).rejects.toMatchObject({ code: 'IO' });
        await staged.cleanup();
        expect(journalExists()).toBe(true);
        expect(versionWhole('1')).toBe(true);
        void journalHeld();
        for (let pass = 0; pass < 3; pass++) {
            await recoverJournal(ctx);
            expect(versionWhole('1'), `pass ${pass + 1}`).toBe(true);
            expect(journalExists()).toBe(true);
        }
        await restart();
        expect(await expectConsistent()).toBe('on:1');
        await expectCleanUninstall();
    });

    it('a reinstall cut short at any step is undone the same way however often recovery runs', async () => {
        for (let hangAt = 1; ; hangAt++) {
            if (hangAt > 1) await freshGame();
            await install('1');
            const cut = await killAt(hangAt, async () => installStaged(ctx, await stage('1'), meta('1')));
            if (!cut) break;
            void journalHeld();
            for (let pass = 0; pass < 3; pass++) {
                await recoverJournal(ctx);
                expect(versionWhole('1'), `step ${hangAt}, pass ${pass + 1}`).toBe(true);
            }
            await restart();
            expect(await expectConsistent()).toBe('on:1');
            await expectCleanUninstall();
        }
    }, 120_000);
});

describe('recovery looks at what a file is, not only where it is', () => {
    it('leaves a file alone that is not the one the unfinished install placed', async () => {
        const added = `${MODS}/C_P.pak`;
        let checked = false;
        for (let hangAt = 1; !checked; hangAt++) {
            if (hangAt > 1) await freshGame();
            await install('1');
            const cut = await killAt(hangAt, async () => installStaged(ctx, await stage('2'), meta('2')));
            expect(cut, 'the update never got as far as placing its new file').toBe(true);
            if (read(added) !== 'v2 c' || (await record())?.version !== '1') continue;
            // Something else has the new file's place by the time the update is undone.
            writeFileSync(game(added), 'not what the update placed');
            await restart();
            expect(read(added)).toBe('not what the update placed');
            for (const [path, data] of Object.entries(VERSIONS['1'] ?? {})) expect(read(path), path).toBe(data);
            expect((await record())?.version).toBe('1');
            expect(journalExists()).toBe(false);
            checked = true;
        }
    }, 60_000);

    it('keeps a leftover stash folder whose copy of a mod file is not the file in the game', async () => {
        await install('1');
        const stash = join(game(MOD_BACKUP_DIR), '.stash-0123456789ab');
        const kept = join(stash, ...`${MODS}/A_P.pak`.split('/'));
        await placeFile(kept, 'v1 a');
        await placeFile(join(stash, ...`${MODS}/B_P.pak`.split('/')), 'v1 b');
        // The game's copy of one file is no longer the mod's: the stash holds the only good one.
        writeFileSync(game(`${MODS}/A_P.pak`), 'overwritten');
        await restart();
        expect(readFileSync(kept, 'utf8')).toBe('v1 a');
        expect(read(`${MODS}/A_P.pak`)).toBe('overwritten');
    });

    it('removes nothing from a leftover stash folder while the manifest cannot be read', async () => {
        await install('1');
        const kept = join(game(MOD_BACKUP_DIR), '.stash-0123456789ab', ...`${MODS}/Old_P.pak`.split('/'));
        await placeFile(kept, 'replaced long ago');
        writeFileSync(join(env.gameRoot, MANIFEST_FILE), '{ not json');
        await restart();
        expect(readFileSync(kept, 'utf8')).toBe('replaced long ago');
    });
});

describe('an unfinished operation and a manifest that cannot be read', () => {
    for (const damage of ['damaged', 'deleted'] as const) {
        it(`never takes a ${damage} manifest as proof that an update was saved`, async () => {
            let cuts = 0;
            for (let hangAt = 1; ; hangAt++) {
                if (hangAt > 1) await freshGame();
                await install('1');
                const cut = await killAt(hangAt, async () => installStaged(ctx, await stage('2'), meta('2')));
                if (!cut) break;
                if (!journalExists()) continue;
                cuts++;
                if (damage === 'damaged') writeFileSync(join(env.gameRoot, MANIFEST_FILE), '{ "format": "uemodhub.manifest", "mods": [');
                else rmSync(join(env.gameRoot, MANIFEST_FILE));
                await restart();
                // One whole version is in the game: the old one wherever it could still be put back.
                const whole = versionWhole('1') ? '1' : versionWhole('2') ? '2' : null;
                expect(whole, `step ${hangAt}: a version was lost`).not.toBeNull();
                expect(journalExists()).toBe(false);
                // The old version is only ever given up for the new one once its stash was already gone.
                if (whole === '2') expect((await record()), `step ${hangAt}`).toBeNull();
                else expect((await record())?.version, `step ${hangAt}`).toBe('1');
            }
            expect(cuts).toBeGreaterThanOrEqual(8);
        }, 120_000);
    }

    it('keeps the files of the old version when the manifest is damaged while they are in the stash', async () => {
        for (let hangAt = 1; ; hangAt++) {
            if (hangAt > 1) await freshGame();
            await install('1');
            const cut = await killAt(hangAt, async () => installStaged(ctx, await stage('2'), meta('2')));
            expect(cut, 'the update never had the old version in its stash').toBe(true);
            if (!existsSync(stashPath(`${MODS}/A_P.pak`)) || read(`${MODS}/C_P.pak`) !== 'v2 c') continue;
            writeFileSync(join(env.gameRoot, MANIFEST_FILE), 'garbage');
            await restart();
            expect(versionWhole('1')).toBe(true);
            expect(read(`${MODS}/C_P.pak`)).toBeNull();
            expect((await record())?.version).toBe('1');
            expect(stashes()).toEqual([]);
            await expectCleanUninstall();
            break;
        }
    }, 60_000);

    it('puts a half-disabled mod back when the manifest is damaged, and keeps its record', async () => {
        await install('1');
        expect(await killAt(4, () => removeMod(ctx, KEY, 'disable'))).toBe(true);
        expect(journalExists()).toBe(true);
        writeFileSync(join(env.gameRoot, MANIFEST_FILE), 'garbage');
        await restart();
        expect(await expectConsistent()).toBe('on:1');
        await expectCleanUninstall();
    });
});

describe('parking a mod over files that are already in its park folder', () => {
    it('keeps a parked file whose place in the game holds something else, and files that are nobody\'s copy', async () => {
        await install('1');
        // What a disable from before the journal leaves behind: the movie is parked and the game's own is back.
        await placeFile(parkPath(INTRO), 'v1 movie');
        writeFileSync(game(INTRO), 'ORIGINAL');
        // A spare copy of a file that is still in the game, and a file found nowhere else.
        await placeFile(parkPath(`${MODS}/A_P.pak`), 'v1 a');
        await placeFile(parkPath(`${MODS}/Old_P.pak`), 'the only copy');
        await removeMod(ctx, KEY, 'disable');
        const parked = (await record()) as ModRecord;
        expect(parked.parked).toBe(true);
        expect(parked.files.map((f) => f.path).sort()).toEqual(Object.keys(VERSIONS['1'] ?? {}).sort());
        for (const [path, data] of Object.entries(VERSIONS['1'] ?? {})) expect(readFileSync(parkPath(path), 'utf8'), path).toBe(data);
        expect(read(INTRO)).toBe('ORIGINAL');
        expect(readFileSync(parkPath(`${MODS}/Old_P.pak`), 'utf8')).toBe('the only copy');
        // Turning it on again places its files and leaves the stray one where it is.
        await unparkMod(ctx, parked);
        expect(versionWhole('1')).toBe(true);
        expect(readFileSync(parkPath(`${MODS}/Old_P.pak`), 'utf8')).toBe('the only copy');
    });

    it('moves an older parked copy out of the way instead of overwriting it', async () => {
        await install('1');
        await placeFile(parkPath(`${MODS}/A_P.pak`), 'an older build of a');
        await removeMod(ctx, KEY, 'disable');
        expect(readFileSync(parkPath(`${MODS}/A_P.pak`), 'utf8')).toBe('v1 a');
        expect(readFileSync(`${parkPath(`${MODS}/A_P.pak`)}.kept`, 'utf8')).toBe('an older build of a');
    });
});
