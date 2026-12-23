/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/catalog/config-index.test.ts
*
* Tests for reading the index of available game configs: validation, fetching, and the fallbacks.
*
*/
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { nullLogger } from '../../base/logger';
import { makeTempDir } from '../../testing/fake-core';
import { CONFIG_INDEX_FILE, CONFIG_INDEX_TTL_MS, createConfigIndex, parseConfigIndex } from './config-index';

const SHA = 'a'.repeat(64);
const index = (games: unknown[]) => ({ format: 'uemodhub.config-index', version: 1, games });
const nexusEntry = { key: 'palworld', name: 'Palworld', nexus: { game: 'palworld', modId: 12 }, github: null, picture: null };
const githubEntry = { key: 'tekken8', name: 'Tekken 8', github: { url: 'https://github.com/dekita/ue-mod-hub/releases/download/configs/tekken8.zip', sha256: SHA } };

let temp: { dir: string; cleanup: () => void };
beforeEach(() => {
    temp = makeTempDir('config-index');
});
afterEach(() => temp.cleanup());

describe('parseConfigIndex', () => {
    it('keeps the valid entries that can be got from somewhere, once per key', () => {
        const entries = parseConfigIndex(
            index([
                nexusEntry,
                githubEntry,
                { ...nexusEntry, name: 'Second Palworld' },
                { key: 'nowhere', name: 'Nowhere' },
                { key: 'Bad Key', name: 'x', nexus: { game: 'x', modId: 1 } },
                { key: 'http', name: 'x', github: { url: 'http://github.com/x.zip', sha256: SHA } },
                { key: 'elsewhere', name: 'x', github: { url: 'https://example.com/x.zip', sha256: SHA } },
                { key: 'no-hash', name: 'x', github: { url: 'https://github.com/x.zip', sha256: 'abc' } },
                { key: 'bad-picture', name: 'x', nexus: { game: 'x', modId: 1 }, picture: 'https://example.com/a.webp' },
                { key: 'nexus-id', name: 'x', nexus: { game: 'x', modId: 'nckllj' } },
            ]),
        );
        expect(entries?.map((e) => e.key)).toEqual(['palworld', 'tekken8']);
        expect(entries?.[1]).toMatchObject({ nexus: null, picture: null });
    });

    it('takes a picture only from the Nexus Mods image hosts', () => {
        const picture = 'https://staticdelivery.nexusmods.com/mods/1/images/1.webp';
        expect(parseConfigIndex(index([{ ...nexusEntry, picture }]))?.[0]?.picture).toBe(picture);
    });

    it('is null for anything that is not an index', () => {
        expect(parseConfigIndex(null)).toBeNull();
        expect(parseConfigIndex({ format: 'uemodhub.config-index', version: 2, games: [] })).toBeNull();
        expect(parseConfigIndex({ games: [nexusEntry] })).toBeNull();
    });

    it('reads every entry of the index shipped with the app, one per shipped config', () => {
        const shipped = JSON.parse(readFileSync(join(__dirname, '../../../../resources', CONFIG_INDEX_FILE), 'utf8')) as { games: unknown[] };
        const entries = parseConfigIndex(shipped);
        expect(entries).toHaveLength(shipped.games.length);
        const configs = readdirSync(join(__dirname, '../../../../resources/games'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
        expect(entries?.map((e) => e.key).sort()).toEqual(expect.arrayContaining(configs.sort()));
    });
});

describe('createConfigIndex', () => {
    const resources = () => join(temp.dir, 'resources');
    const state = () => join(temp.dir, 'state');
    const setup = (fetchText: () => Promise<string>, clock = { now: 0 }) => {
        let calls = 0;
        const created = createConfigIndex({
            resourcesDir: resources(),
            stateDir: state(),
            url: 'https://raw.githubusercontent.com/x/index.json',
            fetchText: () => {
                calls++;
                return fetchText();
            },
            logger: nullLogger,
            now: () => clock.now,
        });
        return { index: created, calls: () => calls, clock };
    };
    const ship = (games: unknown[]) => {
        mkdirSync(resources(), { recursive: true });
        writeFileSync(join(resources(), CONFIG_INDEX_FILE), JSON.stringify(index(games)));
    };

    it('fetches the index, saves it, and fetches again only after an hour or when asked', async () => {
        const { index: configs, calls, clock } = setup(async () => JSON.stringify(index([nexusEntry])));
        expect((await configs.entries()).map((e) => e.key)).toEqual(['palworld']);
        expect(JSON.parse(readFileSync(join(state(), CONFIG_INDEX_FILE), 'utf8')).games[0].key).toBe('palworld');
        await configs.entries();
        expect(calls()).toBe(1);
        clock.now = CONFIG_INDEX_TTL_MS + 1;
        await configs.entries();
        await configs.entries({ refresh: true });
        expect(calls()).toBe(3);
        expect(await configs.entry('palworld')).toMatchObject({ name: 'Palworld' });
        expect(await configs.entry('tekken8')).toBeNull();
    });

    it('uses the saved copy when offline, and the shipped copy when there is none', async () => {
        ship([githubEntry]);
        const offline = setup(async () => {
            throw new Error('offline');
        });
        expect((await offline.index.entries()).map((e) => e.key)).toEqual(['tekken8']);

        await setup(async () => JSON.stringify(index([nexusEntry]))).index.entries();
        const again = setup(async () => 'not json');
        expect((await again.index.entries()).map((e) => e.key)).toEqual(['palworld']);
        // Not fetched again on every call while offline.
        await again.index.entries();
        expect(again.calls()).toBe(1);
    });

    it('is empty, without throwing, when nothing can be read', async () => {
        const { index: configs } = setup(async () => {
            throw new Error('offline');
        });
        expect(await configs.entries()).toEqual([]);
    });
});
