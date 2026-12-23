/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/disable-all.test.ts
* 
* Tests for disabling all mods for a vanilla launch and re-enabling them from cached archives.
* 
*/
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { AppError } from '@shared/errors';
import { buildZip } from '../archive/testing/zip-writer';
import type * as installer from './installer';
import { createFullModsService } from './service';
import type { FullModsService } from './service';
import { GAME_ID, createFakeEnv, placeFile } from './testing/fake-env';
import type { FakeEnv } from './testing/fake-env';

/** Keys whose removal fails (like a file the running game holds open), and a hook run after each removal. */
const failing = vi.hoisted(() => ({ keys: new Set<string>(), afterDisable: null as ((key: string) => Promise<void>) | null }));
vi.mock('./installer', async (importOriginal) => {
    const original = await importOriginal<typeof installer>();
    return {
        ...original,
        removeMod: (async (ctx, key, mode) => {
            if (failing.keys.has(key)) throw new AppError('FILE_CONFLICT', `${key} is in use`);
            const result = await original.removeMod(ctx, key, mode);
            await failing.afterDisable?.(key);
            return result;
        }) as typeof original.removeMod,
    };
});

let env: FakeEnv;
let mods: FullModsService;
beforeEach(async () => {
    env = await createFakeEnv();
    mods = createFullModsService(env.core);
    failing.keys.clear();
    failing.afterDisable = null;
});
afterEach(async () => {
    await env.cleanup();
});

async function installLocal(name: string, file: string): Promise<void> {
    const archivePath = join(env.dir, 'downloads', name);
    await placeFile(archivePath, buildZip([{ name: file, data: name }]));
    await env.waitJob((await mods.installLocal({ gameId: GAME_ID, archivePath })).jobId);
}

describe('disableAll (vanilla launch)', () => {
    it('re-enables what it disabled when one mod fails, and names the ones it could not bring back', async () => {
        await installLocal('A.zip', 'a.pak');
        await installLocal('B.zip', 'b.pak');
        failing.keys.add('local:b');
        // A's archive is gone, and its parked files are removed while it is off, so A cannot be re-enabled.
        const cachedA = (await mods.cacheList()).find((c) => c.inUseBy.includes('local:a'));
        await mods.cacheDelete(cachedA?.id ?? '');
        failing.afterDisable = async (key: string) => {
            if (key === 'local:a') await rm(join(env.gameRoot, 'uemodhub-backups', 'disabled', 'local-a'), { recursive: true, force: true });
        };
        const error = await mods.disableAll(GAME_ID).then(
            () => null,
            (e: unknown) => AppError.from(e),
        );
        expect(error?.code).toBe('FILE_CONFLICT');
        expect(error?.message).toContain('could not be re-enabled: local:a');
    });

    it('rethrows the original error when the rollback works', async () => {
        await installLocal('A.zip', 'a.pak');
        await installLocal('B.zip', 'b.pak');
        failing.keys.add('local:b');
        await expect(mods.disableAll(GAME_ID)).rejects.toMatchObject({ code: 'FILE_CONFLICT', message: 'local:b is in use' });
        expect(await mods.counts(GAME_ID)).toEqual({ installed: 2, enabled: 2 });
    });
});
