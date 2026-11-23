import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { gamesStateFile, loadGameRecords, migrateLegacyGames, saveGameRecords } from './state';
import { makeTempDir } from './testing/fake-core';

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
        expect(loaded).toEqual({ games: [], migratedActiveId: null, fresh: false });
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
