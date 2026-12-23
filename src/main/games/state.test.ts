/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/state.test.ts
* 
* Tests for loading, saving and legacy migration of the persisted games state.
* 
*/
import { writeFileSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { gamesStateFile, loadGameRecords, managedGameKeys, migrateLegacyGames, saveGameRecords } from './state';
import { makeTempDir } from '../testing/fake-core';

const KNOWN = new Set(['palworld', 'stellar-blade', 'tekken8']);

let temp: { dir: string; cleanup: () => void };
beforeEach(() => {
    temp = makeTempDir('state');
});
afterEach(() => temp.cleanup());

describe('migrateLegacyGames', () => {
    it('keeps known games with valid platform/variant and keeps the id format', () => {
        const result = migrateLegacyGames({
            active: 'palworld.steam.game',
            palworld: { steam: { game: 'C:\\Games\\Palworld', server: 'C:\\Games\\PalServer' }, '{UNKNOWN}': { game: 'x' } },
            'stellar-blade': { steam: { undefined: 'C:\\x', demo: 'C:\\SB Demo' } },
            unknowngame: { steam: { game: 'C:\\y' } },
            tekken8: { steam: { game: '' } },
        }, KNOWN);
        expect(result.games.map((g) => g.id)).toEqual(['palworld.steam.game', 'palworld.steam.server', 'stellar-blade.steam.demo']);
        expect(result.games[1]).toEqual({ id: 'palworld.steam.server', gameKey: 'palworld', platform: 'steam', variant: 'server', path: 'C:\\Games\\PalServer' });
        expect(result.migratedActiveId).toBe('palworld.steam.game');
    });

    it('drops an active id that was not migrated and tolerates garbage', () => {
        expect(migrateLegacyGames({ active: 'palworld.{UNKNOWN}.undefined' }, KNOWN).migratedActiveId).toBeNull();
        expect(migrateLegacyGames(null, KNOWN).games).toEqual([]);
        expect(migrateLegacyGames('x', KNOWN).games).toEqual([]);
        expect(migrateLegacyGames([1, 2], KNOWN).games).toEqual([]);
    });
});

describe('managedGameKeys', () => {
    it('reads the keys from games.json, or without one from the legacy store (games with a path only)', async () => {
        const legacy = () => ({ games: { active: 'palworld.steam.game', palworld: { steam: { game: 'C:\\P' } }, tekken8: { steam: { game: '' } }, 'stellar-blade': 'junk' } });
        expect(managedGameKeys(temp.dir, legacy)).toEqual(new Set(['palworld']));
        expect(managedGameKeys(temp.dir, () => null)).toEqual(new Set());

        await saveGameRecords(temp.dir, [{ id: 'tekken8.steam.game', gameKey: 'tekken8', platform: 'steam', variant: 'game', path: 'C:\\T' }]);
        expect(managedGameKeys(temp.dir, legacy)).toEqual(new Set(['tekken8']));

        writeFileSync(gamesStateFile(temp.dir), 'not json');
        expect(managedGameKeys(temp.dir, legacy)).toEqual(new Set());
    });
});

describe('loadGameRecords', () => {
    it('migrates from the legacy store only when there is no state file', async () => {
        const legacy = () => ({ games: { active: 'palworld.steam.game', palworld: { steam: { game: 'C:\\P' } } } });
        const first = await loadGameRecords(temp.dir, KNOWN, legacy);
        expect(first.fresh).toBe(true);
        expect(first.games).toHaveLength(1);

        await saveGameRecords(temp.dir, []);
        const second = await loadGameRecords(temp.dir, KNOWN, legacy);
        expect(second.fresh).toBe(false);
        expect(second.games).toEqual([]);
        expect(JSON.parse(readFileSync(gamesStateFile(temp.dir), 'utf8'))).toEqual({ version: 1, games: [] });
    });

    it('does not migrate over a corrupt state file', async () => {
        mkdirSync(temp.dir, { recursive: true });
        writeFileSync(gamesStateFile(temp.dir), '{not json');
        const loaded = await loadGameRecords(temp.dir, KNOWN, () => ({ games: { palworld: { steam: { game: 'C:\\P' } } } }));
        expect(loaded).toMatchObject({ games: [], migratedActiveId: null, fresh: false });
        expect(loaded.problem).toContain('Nothing in it could be read');
        expect(readFileSync(gamesStateFile(temp.dir), 'utf8')).toBe('{not json');
    });

    it('keeps the valid games of a damaged file, says what was left out, and keeps a copy before the next save', async () => {
        mkdirSync(temp.dir, { recursive: true });
        const good = { id: 'palworld.steam.game', gameKey: 'palworld', platform: 'steam', variant: 'game', path: 'C:\\Games\\Palworld' };
        const damaged = JSON.stringify({ version: 1, games: [good, { ...good, id: 'tekken8.steam.game', gameKey: 'tekken8', platform: 'gog' }, 7] });
        writeFileSync(gamesStateFile(temp.dir), damaged);
        const loaded = await loadGameRecords(temp.dir, KNOWN, () => null);
        expect(loaded.games).toEqual([good]);
        expect(loaded.fresh).toBe(false);
        expect(loaded.problem).toContain('2 game(s) in it could not be read');
        // reading changed nothing
        expect(readFileSync(gamesStateFile(temp.dir), 'utf8')).toBe(damaged);

        const copies = (): string[] => readdirSync(temp.dir).filter((name) => name.startsWith('games.json.corrupt-'));
        expect(copies()).toEqual([]);
        await saveGameRecords(temp.dir, loaded.games);
        expect(copies()).toHaveLength(1);
        expect(readFileSync(join(temp.dir, copies()[0]!), 'utf8')).toBe(damaged);
        await saveGameRecords(temp.dir, loaded.games);
        expect(copies()).toHaveLength(1);
        expect(await loadGameRecords(temp.dir, KNOWN, () => null)).toMatchObject({ games: [good], problem: null });
    });

    it('round-trips records including custom games', async () => {
        const record = {
            id: 'custom-foo.steam.game',
            gameKey: 'custom-foo',
            platform: 'steam' as const,
            variant: 'game' as const,
            path: join(temp.dir, 'Foo'),
            custom: { name: 'Foo', nexusSlug: null, projectRoot: 'Foo', exe: 'Foo' },
        };
        await saveGameRecords(temp.dir, [record, record]);
        expect((await loadGameRecords(temp.dir, KNOWN, () => null)).games).toEqual([record]);
    });
});
