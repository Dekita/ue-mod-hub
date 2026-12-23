/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/vanilla.test.ts
*
* Tests for vanilla play sessions: written down before a mod is switched off, the launch error kept
* when the restore fails too, how long a game may take to start, and restores never overlapping.
*
*/
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@shared/errors';
import { nullLogger } from '../base/logger';
import { makeTempDir } from '../testing/fake-core';
import { EXE_START_TIMEOUT_MS, STORE_START_TIMEOUT_MS, VanillaSessions } from './vanilla';
import type { VanillaDeps } from './vanilla';

let temp: { dir: string; cleanup: () => void };
let sessions: VanillaSessions;
/** Mod key → is it on. */
let mods: Map<string, boolean>;
let running: Set<string>;
let events: string[];
let failEnable: string[];

const GAME = 'palworld.steam.game';
const sessionFile = () => join(temp.dir, 'vanilla-sessions.json');
const stored = (): { gameId: string; modKeys: string[] }[] => (existsSync(sessionFile()) ? JSON.parse(readFileSync(sessionFile(), 'utf8')).sessions : []);

function create(over: Partial<VanillaDeps> = {}): VanillaSessions {
    return new VanillaSessions({
        stateDir: temp.dir,
        logger: nullLogger,
        mods: {
            list: async () => [...mods].map(([key, enabled]) => ({ key, enabled, name: `Mod ${key}` })) as never,
            disableAll: async () => {
                const disabled = [...mods].filter(([, enabled]) => enabled).map(([key]) => key);
                for (const key of disabled) mods.set(key, false);
                events.push('disableAll');
                return disabled;
            },
            enable: async (_gameId, keys) => {
                events.push(`enable ${keys.join(',')}`);
                const failed = keys.filter((key) => failEnable.includes(key));
                for (const key of keys) if (!failed.includes(key)) mods.set(key, true);
                return { failed };
            },
        },
        runningImages: async () => running,
        onRestored: () => undefined,
        notify: (text) => void events.push(`notify ${text}`),
        pollMs: 1000,
        ...over,
    });
}

beforeEach(() => {
    temp = makeTempDir('vanilla');
    mods = new Map([
        ['a', true],
        ['b', true],
        ['off', false],
    ]);
    running = new Set();
    events = [];
    failEnable = [];
    sessions = create();
});
afterEach(() => {
    sessions.dispose();
    vi.useRealTimers();
    temp.cleanup();
});

describe('starting a vanilla session', () => {
    it('writes the session down before a single mod is switched off', async () => {
        let onFileWhenDisabling: string[] | null = null;
        sessions = create({
            mods: {
                list: async () => [...mods].map(([key, enabled]) => ({ key, enabled, name: key })) as never,
                disableAll: async () => {
                    onFileWhenDisabling = stored().find((s) => s.gameId === GAME)?.modKeys ?? null;
                    mods.set('a', false);
                    mods.set('b', false);
                    return ['a', 'b'];
                },
                enable: async () => ({ failed: [] }),
            },
        });
        await sessions.start(GAME, ['Game.exe'], async () => undefined);
        expect(onFileWhenDisabling).toEqual(['a', 'b']);
        expect(stored()).toMatchObject([{ gameId: GAME, modKeys: ['a', 'b'] }]);
    });

    it('brings the mods back from that session when the app stopped halfway through switching them off', async () => {
        // The first app run: the session is on file, one mod is off, then nothing more happens (a crash).
        const crashed = create({
            mods: {
                list: async () => [...mods].map(([key, enabled]) => ({ key, enabled, name: key })) as never,
                disableAll: () => {
                    mods.set('a', false);
                    return new Promise<string[]>(() => undefined);
                },
                enable: async () => ({ failed: [] }),
            },
        });
        void crashed.start(GAME, ['Game.exe'], async () => undefined);
        await vi.waitFor(() => expect(mods.get('a')).toBe(false));
        expect(stored()).toMatchObject([{ gameId: GAME, modKeys: ['a', 'b'] }]);

        // The next start: only the mod that is off is switched on again, and the session is done.
        await sessions.resumePending();
        expect(events).toEqual(['enable a']);
        expect(mods.get('a')).toBe(true);
        expect(stored()).toEqual([]);
    });

    it('switches back on what it switched off when switching off fails, and leaves no session', async () => {
        sessions = create({
            mods: {
                list: async () => [...mods].map(([key, enabled]) => ({ key, enabled, name: key })) as never,
                disableAll: async () => {
                    mods.set('a', false);
                    throw new AppError('IO', 'b is locked');
                },
                enable: async (_gameId, keys) => {
                    for (const key of keys) mods.set(key, true);
                    return { failed: [] };
                },
            },
        });
        let launched = false;
        await expect(
            sessions.start(GAME, ['Game.exe'], async () => {
                launched = true;
            }),
        ).rejects.toMatchObject({ code: 'IO', message: 'b is locked' });
        expect(launched).toBe(false);
        expect(mods.get('a')).toBe(true);
        expect(stored()).toEqual([]);
        expect(sessions.isWatching(GAME)).toBe(false);
    });

    it('keeps no session for a game with no mods switched on', async () => {
        mods = new Map([['off', false]]);
        await sessions.start(GAME, ['Game.exe'], async () => undefined);
        expect(stored()).toEqual([]);
        expect(sessions.isWatching(GAME)).toBe(false);
    });
});

describe('a launch that fails', () => {
    it('restores the mods and reports the launch error', async () => {
        await expect(
            sessions.start(GAME, ['Game.exe'], async () => {
                throw new AppError('GAME_INVALID', 'The game exe is gone.');
            }),
        ).rejects.toMatchObject({ code: 'GAME_INVALID', message: 'The game exe is gone.' });
        expect(mods.get('a')).toBe(true);
        expect(stored()).toEqual([]);
    });

    it('still reports the launch error first when the mods can not be switched back on either', async () => {
        failEnable = ['b'];
        const error = await sessions
            .start(GAME, ['Game.exe'], async () => {
                throw new AppError('GAME_INVALID', 'The game exe is gone.');
            })
            .then(
                () => null,
                (failure: unknown) => failure as AppError,
            );
        expect(error).toMatchObject({ code: 'GAME_INVALID' });
        expect(error?.message.startsWith('The game exe is gone.')).toBe(true);
        // What could not be switched back on is said too, and stays in the session for the next try.
        expect(error?.message).toContain('could not be enabled again: Mod b');
        expect(stored()).toMatchObject([{ gameId: GAME, modKeys: ['b'] }]);
    });
});

describe('waiting for the game to start', () => {
    /** Lets file reads and writes that are under way finish (timers are faked, the disk is not). */
    const idle = async (until?: () => boolean): Promise<void> => {
        const deadline = performance.now() + 2000;
        // With nothing to wait for: a number of turns of the event loop, enough for a pending write to land.
        for (let turn = 0; until ? !until() && performance.now() < deadline : turn < 200; turn++) await new Promise((resolve) => setImmediate(resolve));
    };
    const advance = async (ms: number): Promise<void> => {
        await vi.advanceTimersByTimeAsync(ms);
        await idle();
    };
    /** The mods are on again and the session is off the file. (The file is not read while it may be being written.) */
    const modsBack = async (): Promise<void> => {
        await idle(() => mods.get('a') === true);
        // Real time for the write that follows (and a turn of the faked clock, should it be waiting to retry).
        for (let round = 0; round < 40; round++) {
            const until = performance.now() + 50;
            await idle(() => performance.now() >= until);
            await vi.advanceTimersByTimeAsync(500);
            if (stored().length === 0) return;
        }
    };
    const neverSeen = async (viaStore: boolean, ms: number): Promise<void> => {
        await sessions.start(GAME, ['game.exe'], async () => undefined, { viaStore });
        await advance(ms);
    };

    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    });

    it('gives a game started from its exe a few minutes before its mods come back', async () => {
        await neverSeen(false, EXE_START_TIMEOUT_MS - 2000);
        expect(mods.get('a')).toBe(false);
        await advance(5000);
        await modsBack();
        expect(mods.get('a')).toBe(true);
        expect(stored()).toEqual([]);
    });

    it('gives a game started through the store much longer: the mods stay off while the store client is still busy', async () => {
        expect(STORE_START_TIMEOUT_MS).toBeGreaterThanOrEqual(10 * EXE_START_TIMEOUT_MS);
        await neverSeen(true, EXE_START_TIMEOUT_MS + 60_000);
        expect(mods.get('a')).toBe(false);
        expect(sessions.isWatching(GAME)).toBe(true);
        // The game shows up at last (after an update), is played, and exits: only then are the mods back.
        running = new Set(['game.exe']);
        await advance(10 * 60_000);
        expect(mods.get('a')).toBe(false);
        running = new Set();
        await advance(5000);
        await modsBack();
        expect(mods.get('a')).toBe(true);
    });

    it('still gives up on a store launch in the end', async () => {
        await neverSeen(true, STORE_START_TIMEOUT_MS + 5000);
        await modsBack();
        expect(mods.get('a')).toBe(true);
        expect(stored()).toEqual([]);
    });
});

describe('reconcile', () => {
    it('waits for a restore that is under way, and for a session being started, before it looks at the mods', async () => {
        await sessions.start(GAME, ['Game.exe'], async () => undefined);
        events = [];
        let release: () => void = () => undefined;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        sessions.dispose();
        sessions = create({
            mods: {
                list: async () => {
                    events.push('list');
                    return [...mods].map(([key, enabled]) => ({ key, enabled, name: key })) as never;
                },
                disableAll: async () => [],
                enable: async (_gameId, keys) => {
                    events.push('enable starts');
                    // Halfway: one mod is on, the other not yet.
                    mods.set(keys[0]!, true);
                    await gate;
                    for (const key of keys) mods.set(key, true);
                    events.push('enable ends');
                    return { failed: [] };
                },
            },
        });
        const restoring = sessions.restore(GAME);
        await vi.waitFor(() => expect(events).toContain('enable starts'));
        // The mods service reports a change (as it does for each mod it switches on) while the restore runs.
        const reconciled = sessions.reconcile().then(() => events.push('reconciled'));
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(events).toEqual(['list', 'enable starts']);
        release();
        await Promise.all([restoring, reconciled]);
        expect(events).toEqual(['list', 'enable starts', 'enable ends', 'reconciled']);
        expect(stored()).toEqual([]);
    });
});
