import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '@shared/errors';
import type { ManagedGame } from '@shared/types';
import type { GamePaths, ResolvedGame, SecretsService } from '../core';
import { serverIdFromAddress } from '../base/ids';
import { nullLogger } from '../base/logger';
import { discordInvite } from './schema';
import { createServersServiceImpl, SERVER_LIST_URL } from './service';

/** A sample of the server-list response as the previous app documented it, plus the fields its details view read. */
const SAMPLE_SERVER = {
    difficulty: 'Normal',
    dayTimeSpeedRate: 1,
    expRate: 1,
    deathPenalty: 'ItemAndEquipment',
    bEnablePlayerToPlayerDamage: false,
    coopPlayerMaxNum: 4,
    serverPlayerMaxNum: 32,
    serverName: 'Default Palworld Server',
    serverDescription: '',
    adminPassword: false,
    serverPassword: false,
    publicPort: 8211,
    publicIP: '',
    rCONEnabled: false,
    rCONPort: 25575,
    region: '',
    bUseAuth: true,
    banListURL: 'https://api.palworldgame.com/api/banlist.txt',
    allowConnectPlatform: 'Steam',
    logFormatType: 'Text',
    supplyDropSpan: 180,
    DekitaWasHere: true,
    gameVersion: 'v0.3.4.56710',
    palhubServerURL: '203.0.113.5:8211',
    splashURL: 'https://staticdelivery.nexusmods.com/mods/6063/images/1313/1313-1712987634-744711640.png',
    logo: 'https://staticdelivery.nexusmods.com/mods/6063/images/1313/1313-1712300471-2085536369.jpeg',
    playerCount: 3,
    discordServerID: 'WyTdramBkm',
    longServerDescription: '# Welcome\n<script>alert(1)</script>',
    mods: { required: { '1204': '6790', '577': '6185', '487': '6179' }, optional: { '489': '7711' }, blocked: {} },
};

const LOCKED_SERVER = {
    serverName: 'Locked',
    serverPassword: true,
    palhubServerURL: 'locked.example:8211',
    splashURL: 'javascript:alert(1)',
    playerCount: 'many',
    mods: { required: { abc: '1', '5': 'x', '6': 7 } },
};

const LIST = { success: true, servers: [SAMPLE_SERVER, LOCKED_SERVER, { serverName: 'no address' }, 42] };
const SAMPLE_ID = serverIdFromAddress('203.0.113.5:8211');
const LOCKED_ID = serverIdFromAddress('locked.example:8211');

let dir: string;
beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'uemh-servers-'));
});
afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
});

function setup(options: { body?: string; gameKey?: string; variant?: ManagedGame['variant'] } = {}) {
    const passwords = new Map<string, string>();
    const textCalls: string[] = [];
    const launches: string[] = [];
    const gameKey = options.gameKey ?? 'palworld';
    const variant = options.variant ?? 'game';
    const game = { id: `${gameKey}.steam.${variant}`, gameKey, variant, name: 'Palworld', nexusSlug: gameKey } as ManagedGame;
    const secrets: SecretsService = {
        getNexusKey: () => null,
        setNexusKey: () => undefined,
        getServerPassword: (id) => passwords.get(id) ?? null,
        setServerPassword: (id, pw) => {
            if (pw === null) passwords.delete(id);
            else passwords.set(id, pw);
        },
    };
    const servers = createServersServiceImpl({
        logger: nullLogger,
        secrets,
        modloader: { status: async () => { throw new Error('unused'); }, installAppMods: async () => 0 },
        downloads: {
            text: async (url) => {
                textCalls.push(url);
                return options.body ?? JSON.stringify(LIST);
            },
            toFile: async () => {
                throw new Error('not used');
            },
        },
        games: {
            list: async () => [game],
            resolve: async (id) => {
                if (id !== game.id) throw new AppError('GAME_NOT_FOUND', 'nope');
                return { id, gameKey, variant, paths: { content: dir } as GamePaths } as ResolvedGame;
            },
            findByNexusSlug: async () => null,
            catalog: () => [],
            launch: async (id) => {
                launches.push(id);
            },
            refresh: async () => undefined,
        },
    });
    return { servers, passwords, textCalls, launches, game };
}

describe('servers.list', () => {
    it('maps the legacy sample', async () => {
        const { servers, game, textCalls } = setup();
        const list = await servers.list(game.id);
        expect(textCalls).toEqual([SERVER_LIST_URL]);
        expect(list).toHaveLength(2);
        expect(list[0]).toEqual({
            id: SAMPLE_ID,
            gameKey: 'palworld',
            name: 'Default Palworld Server',
            description: '',
            longDescription: '# Welcome\n<script>alert(1)</script>',
            splashUrl: SAMPLE_SERVER.splashURL,
            logoUrl: SAMPLE_SERVER.logo,
            gameVersion: 'v0.3.4.56710',
            platform: 'Steam',
            players: 3,
            maxPlayers: 32,
            hasPassword: false,
            discordInvite: 'https://discord.gg/WyTdramBkm',
            requiredModCount: 3,
            optionalModCount: 1,
            hasSavedPassword: false,
        });
        expect(list[1]).toMatchObject({ id: LOCKED_ID, hasPassword: true, splashUrl: null, players: null, requiredModCount: 1, description: '' });
        expect(JSON.stringify(list)).not.toContain('203.0.113.5');
    });

    it('caches for a minute; refresh bypasses', async () => {
        const { servers, game, textCalls } = setup();
        await servers.list(game.id);
        await servers.list(game.id);
        expect(textCalls).toHaveLength(1);
        await servers.list(game.id, true);
        expect(textCalls).toHaveLength(2);
    });

    it('returns [] for other games without fetching', async () => {
        const { servers, game, textCalls } = setup({ gameKey: 'hogwartslegacy' });
        expect(await servers.list(game.id)).toEqual([]);
        expect(textCalls).toHaveLength(0);
    });

    it('rejects malformed lists', async () => {
        const { servers, game } = setup({ body: '<html>' });
        await expect(servers.list(game.id)).rejects.toMatchObject({ code: 'NETWORK' });
    });

    it('reports saved passwords', async () => {
        const { servers, game, passwords } = setup();
        passwords.set(LOCKED_ID, 'pw');
        expect((await servers.list(game.id)).find((s) => s.id === LOCKED_ID)?.hasSavedPassword).toBe(true);
    });
});

describe('modEntries', () => {
    it('returns required and optionally optional mods', async () => {
        const { servers } = setup();
        const required = await servers.modEntries(SAMPLE_ID, false);
        expect(required.gameKey).toBe('palworld');
        expect(required.entries).toEqual(
            expect.arrayContaining([
                { modId: 1204, fileId: 6790 },
                { modId: 577, fileId: 6185 },
                { modId: 487, fileId: 6179 },
            ]),
        );
        expect(required.entries).toHaveLength(3);
        expect((await servers.modEntries(SAMPLE_ID, true)).entries).toContainEqual({ modId: 489, fileId: 7711 });
        await expect(servers.modEntries('unknown', false)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
});

describe('servers.join', () => {
    const configFile = () => join(dir, 'palhub.launch.config.json');

    it('writes the legacy auto-join file and launches', async () => {
        const { servers, game, launches } = setup();
        await servers.join({ gameId: game.id, serverId: SAMPLE_ID });
        expect(JSON.parse(await readFile(configFile(), 'utf8'))).toEqual({ 'auto-join-server': { path: '203.0.113.5:8211', pass: '' } });
        expect(launches).toEqual([game.id]);
    });

    it('remembers, reuses and forgets passwords', async () => {
        const { servers, game, passwords } = setup();
        await servers.join({ gameId: game.id, serverId: LOCKED_ID, password: 'hunter2', remember: true });
        expect(passwords.get(LOCKED_ID)).toBe('hunter2');
        await servers.join({ gameId: game.id, serverId: LOCKED_ID });
        expect(JSON.parse(await readFile(configFile(), 'utf8'))).toEqual({ 'auto-join-server': { path: 'locked.example:8211', pass: 'hunter2' } });
        servers.forgetPassword(LOCKED_ID);
        expect(passwords.has(LOCKED_ID)).toBe(false);
        await expect(servers.join({ gameId: game.id, serverId: LOCKED_ID })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
        await servers.join({ gameId: game.id, serverId: LOCKED_ID, password: 'x', remember: false });
        expect(passwords.has(LOCKED_ID)).toBe(false);
    });

    it('refuses non-Palworld games and the demo/server variants', async () => {
        for (const options of [{ gameKey: 'hogwartslegacy' }, { variant: 'server' as const }, { variant: 'demo' as const }]) {
            const { servers, game, launches } = setup(options);
            await expect(servers.join({ gameId: game.id, serverId: SAMPLE_ID })).rejects.toMatchObject({ code: 'UNSUPPORTED' });
            expect(launches).toEqual([]);
        }
    });
});

describe('discordInvite', () => {
    it.each([
        ['WyTdramBkm', 'https://discord.gg/WyTdramBkm'],
        ['https://discord.gg/abc123', 'https://discord.gg/abc123'],
        ['https://discord.com/invite/abc123', 'https://discord.gg/abc123'],
        ['https://evil.example/abc', null],
        ['javascript:alert(1)', null],
    ])('%s', (input, expected) => {
        expect(discordInvite(input)).toBe(expected);
    });
});
