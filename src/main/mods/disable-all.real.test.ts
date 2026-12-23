/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/disable-all.real.test.ts
*
* Disabling all mods for a vanilla launch against the real installer: the failure is a file that
* cannot be moved (as when the running game holds it open), not a stubbed removeMod.
*
*/
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { AppError } from '@shared/errors';
import { buildZip } from '../archive/testing/zip-writer';
import { MOD_JOURNAL_FILE } from '../game-files/app-files';
import type * as fsutil from './fsutil';
import { createFullModsService } from './service';
import type { FullModsService } from './service';
import { GAME_ID, createFakeEnv, placeFile } from './testing/fake-env';
import type { FakeEnv } from './testing/fake-env';

/** Files that cannot be moved, by the end of their path (either side of the move). */
/** `onceThere`: files that become locked as soon as they have been moved to that place. */
const locked = vi.hoisted(() => ({ suffixes: new Set<string>(), onceThere: new Set<string>() }));
vi.mock('./fsutil', async (importOriginal) => {
    const original = await importOriginal<typeof fsutil>();
    const isLocked = (path: string): boolean => [...locked.suffixes].some((suffix) => path.split(sep).join('/').endsWith(suffix));
    return {
        ...original,
        moveFile: (async (from, to) => {
            if (isLocked(from) || isLocked(to)) throw Object.assign(new Error(`EBUSY: resource busy or locked, rename '${from}'`), { code: 'EBUSY' });
            await original.moveFile(from, to);
            const arrived = [...locked.onceThere].find((suffix) => to.split(sep).join('/').endsWith(suffix));
            if (arrived) locked.suffixes.add(arrived);
        }) as typeof original.moveFile,
    };
});

const MODS = 'Pal/Content/Paks/~mods';
let env: FakeEnv;
let mods: FullModsService;
beforeEach(async () => {
    env = await createFakeEnv();
    mods = createFullModsService(env.core);
    locked.suffixes.clear();
    locked.onceThere.clear();
});
afterEach(async () => {
    await env.cleanup();
});

const inGame = (rel: string): string => join(env.gameRoot, ...rel.split('/'));
const parked = (key: string, rel: string): string => join(env.gameRoot, 'uemodhub-backups', 'disabled', key, ...rel.split('/'));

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

describe('disableAll on the real installer', () => {
    it('puts every mod back when one file of one mod cannot be moved', async () => {
        await installLocal('A.zip', ['a.pak']);
        await installLocal('B.zip', ['b1.pak', 'b2.pak']);
        // The game holds one of B's two files: B is half parked, then put back whole.
        locked.suffixes.add(`${MODS}/b2.pak`);
        const error = await failure(mods.disableAll(GAME_ID));
        expect(error).toMatchObject({ code: 'IO', message: expect.stringMatching(/could not be moved/) });
        expect(error?.message).not.toContain('could not be re-enabled');

        expect(await mods.counts(GAME_ID)).toEqual({ installed: 2, enabled: 2 });
        for (const file of ['a.pak', 'b1.pak', 'b2.pak']) expect(existsSync(inGame(`${MODS}/${file}`)), file).toBe(true);
        expect(readFileSync(inGame(`${MODS}/b1.pak`), 'utf8')).toBe('B.zip:b1.pak');
        // Nothing is left half done: no journal, no park folders, and every file still verifies.
        expect(existsSync(join(env.gameRoot, MOD_JOURNAL_FILE))).toBe(false);
        expect(existsSync(join(env.gameRoot, 'uemodhub-backups'))).toBe(false);
        expect((await mods.verify(GAME_ID)).map((report) => report.ok)).toEqual([true, true]);

        // Once the game lets go of the file, the same call works.
        locked.suffixes.clear();
        expect((await mods.disableAll(GAME_ID)).sort()).toEqual(['local:a', 'local:b']);
        expect(await mods.counts(GAME_ID)).toEqual({ installed: 2, enabled: 0 });
        expect(existsSync(parked('local-b', `${MODS}/b2.pak`))).toBe(true);
    });

    it('names a mod it could not turn back on, and that mod is recovered by the next operation', async () => {
        await installLocal('A.zip', ['a.pak']);
        await installLocal('B.zip', ['b.pak']);
        // B cannot be parked; and by the time A is turned back on, its file is stuck in the park folder.
        locked.suffixes.add(`${MODS}/b.pak`);
        locked.onceThere.add(`local-a/${MODS}/a.pak`);
        const error = await failure(mods.disableAll(GAME_ID));
        expect(error).toMatchObject({ code: 'IO' });
        expect(error?.message).toContain('could not be re-enabled: local:a');
        // A is off and whole in its park folder; B never left the game.
        expect(existsSync(parked('local-a', `${MODS}/a.pak`))).toBe(true);
        expect(existsSync(inGame(`${MODS}/b.pak`))).toBe(true);

        locked.suffixes.clear();
        locked.onceThere.clear();
        await mods.setEnabled(GAME_ID, 'local:a', true);
        expect(readFileSync(inGame(`${MODS}/a.pak`), 'utf8')).toBe('A.zip:a.pak');
        expect(await mods.counts(GAME_ID)).toEqual({ installed: 2, enabled: 2 });
        expect(existsSync(join(env.gameRoot, MOD_JOURNAL_FILE))).toBe(false);
    });
});
