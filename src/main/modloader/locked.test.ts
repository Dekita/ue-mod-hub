/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/modloader/locked.test.ts
* 
* Tests for locked-file errors when a running game holds loader files open.
* 
* A running game keeps its DLLs open: removing or overwriting them fails with EBUSY.
* 
*/
import { existsSync, readFileSync } from 'node:fs';
import type * as FsPromises from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModloaderSpec } from '@shared/types';
import type { NexusService, ResolvedGame } from '../core';
import { GAME_CATALOG } from '../games/testing/builtin-catalog';
import { createFakeCore, makeTempDir, writeTree } from '../testing/fake-core';
import type { FakeCore } from '../testing/fake-core';
import { MODLOADER_RECORD_FILE as RECORD_FILE } from '../game-files/app-files';
import { createModloaderManager } from './service';
import type { ModloaderManager } from './service';
import { nexusState, release, resolvedGame } from './testing/fixtures';

const locked = vi.hoisted(() => ({ paths: [] as string[] }));
const isLocked = (path: unknown): boolean => locked.paths.some((p) => String(path).replace(/\\/g, '/').endsWith(p));
const busy = () => Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });

vi.mock('node:fs/promises', async (importOriginal) => {
    const actual = await importOriginal<typeof FsPromises>();
    return {
        ...actual,
        rm: async (path: Parameters<typeof actual.rm>[0], options?: Parameters<typeof actual.rm>[1]) => {
            if (isLocked(path)) throw busy();
            return actual.rm(path, options);
        },
        copyFile: async (from: Parameters<typeof actual.copyFile>[0], to: Parameters<typeof actual.copyFile>[1], mode?: number) => {
            if (isLocked(to)) throw busy();
            return actual.copyFile(from, to, mode);
        },
    };
});

let temp: { dir: string; cleanup: () => void };
let fake: FakeCore;
let manager: ModloaderManager;
let game: ResolvedGame;
let root: string;

const DNA_SPEC: ModloaderSpec = { kind: 'dna', required: false, sources: [{ type: 'github', repo: 'owner/dna' }], patches: {}, settings: {} };

beforeEach(async () => {
    locked.paths = [];
    temp = makeTempDir('dna-locked');
    fake = createFakeCore(temp.dir);
    root = join(temp.dir, 'StellarBlade');
    writeTree(root, { 'SB.exe': '', 'SB/Content/Paks/pakchunk0.pak': '' });
    game = await resolvedGame(GAME_CATALOG.find((g) => g.key === 'stellar-blade')!, 'game', 'steam', root, [DNA_SPEC]);
    fake.core.games = { configs: { inspectArchive: async () => Promise.reject(new Error('not used')), importArchive: async () => Promise.reject(new Error('not used')) }, resolve: async () => game, refresh: async () => undefined, list: async () => [], catalog: () => [], findByNexusSlug: async () => null, summaries: async () => [], launch: async () => undefined };
    fake.core.nexus = { state: () => nexusState(false), pendingNxm: () => [], nxmGrant: () => null } as unknown as NexusService;
    manager = createModloaderManager(fake.core);
    fake.remote.set('https://api.github.com/repos/owner/dna/releases/latest', release('v1.0', 'DNA-1.0-StellarBlade.zip'));
    fake.remote.set('https://github.com/o/r/releases/download/v1.0/DNA-1.0-StellarBlade.zip', 'zip');
    fake.archives.set(join(fake.settings.cacheDir, 'modloader', 'dna', 'github-v1.0-DNA-1.0-StellarBlade.zip'), {
        'SB/Binaries/Win64/version.dll': 'loader',
        'SB/DNA/DNA.dll': 'core',
        'SB/DNA/Core/ConfigMenu/ConfigMenu.dll': 'menu',
    });
});
afterEach(() => temp.cleanup());

const record = () => JSON.parse(readFileSync(join(root, RECORD_FILE), 'utf8'));

describe('locked loader files', () => {
    it('uninstall keeps what it could not remove on record and asks to close the game; a retry finishes', async () => {
        await (await manager.install(game.id, 'dna')).done;
        locked.paths = ['SB/DNA/DNA.dll'];
        await expect(manager.uninstall(game.id, 'dna')).rejects.toMatchObject({ code: 'IO', message: expect.stringContaining('Close the game') });
        expect(record().loaders.dna.files).toEqual(['SB/DNA/DNA.dll']);
        expect(existsSync(join(root, 'SB/Binaries/Win64/version.dll'))).toBe(false);
        expect((await manager.status(game))[0]).toMatchObject({ state: 'installed' });

        locked.paths = [];
        await manager.uninstall(game.id, 'dna');
        expect(existsSync(join(root, RECORD_FILE))).toBe(false);
        expect(existsSync(join(root, 'SB/DNA'))).toBe(false);
    });

    it('an install that cannot overwrite a file fails with the same message and leaves the game as it was', async () => {
        writeTree(root, { 'SB/DNA/DNA.dll': 'running' });
        locked.paths = ['SB/DNA/DNA.dll'];
        await expect((await manager.install(game.id, 'dna')).done).rejects.toMatchObject({ code: 'IO', message: expect.stringContaining('Close the game') });
        expect(readFileSync(join(root, 'SB/DNA/DNA.dll'), 'utf8')).toBe('running');
        expect(existsSync(join(root, 'SB/Binaries/Win64/version.dll'))).toBe(false);
        expect(existsSync(join(root, RECORD_FILE))).toBe(false);
    });
});
