import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '@shared/errors';
import type { GameDefinition, ManagedGame, NxmRequest } from '@shared/types';
import { createNexusServiceImpl } from './service';
import type { NexusOptions, NexusServiceImpl } from './service';
import { fakeCore, fakeFetch, json } from './testing';
import type { Route } from './testing';

const KEY = 'test-api-key-SECRET-123';
const HOUR = 3_600_000;
const API = '/v1/games/palworld/mods';

const rawMod = (id: number, extra: Record<string, unknown> = {}) => ({
    mod_id: id,
    domain_name: 'palworld',
    name: `Mod ${id} name`,
    summary: 'sum',
    description: '[b]desc[/b]',
    picture_url: 'https://staticdelivery.nexusmods.com/x.png',
    version: '1.2',
    author: 'Auth',
    uploaded_by: 'Uploader',
    uploaded_users_profile_url: 'https://www.nexusmods.com/users/1',
    mod_downloads: 100,
    mod_unique_downloads: 50,
    endorsement_count: 7,
    created_timestamp: 1_700_000_000,
    updated_timestamp: 1_700_000_100,
    available: true,
    contains_adult_content: false,
    status: 'published',
    some_new_field: { nested: true },
    ...extra,
});

const validateBody = { user_id: 42, key: KEY, name: 'Tester', email: 'me@example.com', is_premium: false, is_supporter: true, profile_url: 'https://a/b.png' };
const rl = { 'x-rl-daily-remaining': '19990', 'x-rl-daily-limit': '20000', 'x-rl-hourly-remaining': '499', 'x-rl-hourly-limit': '500' };

let dir: string;
let clock: number;

beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'uemh-nexus-'));
    clock = 1_735_000_000_000;
});
afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
});

function setup(
    routes: Record<string, Route>,
    opts: { key?: string | null; games?: ManagedGame[]; findThrows?: boolean; catalog?: GameDefinition[]; activeGameId?: string | null; service?: Partial<NexusOptions> } = {},
) {
    const fetcher = fakeFetch({ '/v1/users/validate.json': () => json(validateBody, { headers: rl }), ...routes });
    const core = fakeCore(dir, {
        key: opts.key === undefined ? KEY : opts.key,
        games: opts.games,
        findThrows: opts.findThrows,
        catalog: opts.catalog,
        activeGameId: opts.activeGameId,
    });
    const nexus: NexusServiceImpl = createNexusServiceImpl(core.deps, {
        appVersion: '9.9.9',
        fetch: fetcher.impl,
        now: () => clock,
        cacheWriteDelayMs: 10,
        ...opts.service,
    });
    return { nexus, fetcher, ...core };
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
    try {
        await promise;
    } catch (error) {
        expect(error).toBeInstanceOf(AppError);
        return (error as AppError).code;
    }
    return 'resolved';
}

describe('requests and mapping', () => {
    it('sends the required headers and maps a mod', async () => {
        const { nexus, fetcher } = setup({ [`${API}/5.json`]: () => json(rawMod(5)) });
        const mod = await nexus.getMod('palworld', 5);
        expect(mod).toEqual({
            modId: 5,
            gameSlug: 'palworld',
            name: 'Mod 5 name',
            summary: 'sum',
            description: '[b]desc[/b]',
            pictureUrl: 'https://staticdelivery.nexusmods.com/x.png',
            version: '1.2',
            author: 'Auth',
            uploaderName: 'Uploader',
            uploaderProfileUrl: 'https://www.nexusmods.com/users/1',
            downloads: 100,
            uniqueDownloads: 50,
            endorsements: 7,
            createdAt: new Date(1_700_000_000_000).toISOString(),
            updatedAt: new Date(1_700_000_100_000).toISOString(),
            available: true,
            adult: false,
            url: 'https://www.nexusmods.com/palworld/mods/5',
        });
        const request = fetcher.requests.find((r) => r.url.endsWith('/mods/5.json'));
        expect(request?.headers).toMatchObject({ apikey: KEY, 'application-name': 'UE Mod Hub', 'application-version': '9.9.9' });
        expect(request?.headers['user-agent']).toContain('UE Mod Hub/9.9.9');
    });

    it('tolerates missing and mistyped optional fields', async () => {
        const { nexus } = setup({ [`${API}/6.json`]: () => json({ mod_id: 6, version: 3, picture_url: 'javascript:alert(1)', status: 'hidden' }) });
        const mod = await nexus.getMod('palworld', 6);
        expect(mod).toMatchObject({ name: 'Mod 6', version: '', pictureUrl: null, available: false, createdAt: null, downloads: 0 });
    });

    it('maps files: categories, sizes, timestamps', async () => {
        const files = [
            { file_id: 1, name: 'Main', file_name: 'main.zip', version: '1', category_name: 'MAIN', is_primary: true, size_kb: 2, uploaded_timestamp: 1_700_000_000, description: 'd', changelog_html: '<p>x</p>' },
            { file_id: 2, name: 'Old', category_name: 'OLD_VERSION', size_in_bytes: 1234 },
            { file_id: 3, category_name: null, size: 1 },
            { file_id: 'bad' },
        ];
        const { nexus } = setup({ [`${API}/5/files.json`]: () => json({ files, file_updates: [] }) });
        const result = await nexus.getFiles('palworld', 5);
        expect(result).toHaveLength(3);
        expect(result[0]).toEqual({
            fileId: 1,
            name: 'Main',
            fileName: 'main.zip',
            version: '1',
            category: 'main',
            isPrimary: true,
            sizeBytes: 2048,
            uploadedAt: new Date(1_700_000_000_000).toISOString(),
            description: 'd',
            changelogHtml: '<p>x</p>',
        });
        expect(result[1]).toMatchObject({ category: 'old', sizeBytes: 1234, isPrimary: false, changelogHtml: null });
        expect(result[2]).toMatchObject({ category: 'other', sizeBytes: 1024, name: 'File 3' });
    });

    it('loads feeds and tracked mods for the game only', async () => {
        const { nexus, fetcher } = setup({
            [`${API}/trending.json`]: () => json([rawMod(1), rawMod(2), { nope: true }]),
            '/v1/user/tracked_mods.json': () =>
                json([
                    { mod_id: 1, domain_name: 'palworld' },
                    { mod_id: 9, domain_name: 'skyrim' },
                    { mod_id: 3, domain_name: 'palworld' },
                    { mod_id: 4, domain_name: 'palworld' },
                ]),
            [`${API}/1.json`]: () => json(rawMod(1)),
            [`${API}/3.json`]: () => json(rawMod(3)),
            // mod 4 was removed: 404 -> skipped
        });
        expect((await nexus.feed('palworld', 'trending')).map((m) => m.modId)).toEqual([1, 2]);
        expect((await nexus.feed('palworld', 'tracked')).map((m) => m.modId)).toEqual([1, 3]);
        expect(fetcher.requests.some((r) => r.url.includes('/skyrim/'))).toBe(false);
    });

    it('resolves download links, with nxm key/expires when given', async () => {
        const { nexus, fetcher } = setup({
            [`${API}/5/files/7/download_link.json`]: () => json([{ name: 'CDN', short_name: 'cdn', URI: 'https://cdn.example/f.zip?md5=x' }]),
        });
        expect(await nexus.getDownloadUrl('palworld', 5, 7)).toBe('https://cdn.example/f.zip?md5=x');
        await nexus.getDownloadUrl('palworld', 5, 7, { key: 'nxmkey', expires: 123 });
        const last = new URL(fetcher.requests.at(-1)?.url ?? '');
        expect(last.searchParams.get('key')).toBe('nxmkey');
        expect(last.searchParams.get('expires')).toBe('123');
    });
});

describe('errors', () => {
    it('NEXUS_NO_KEY without a key', async () => {
        const { nexus, fetcher } = setup({}, { key: null });
        expect(await codeOf(nexus.getMod('palworld', 1))).toBe('NEXUS_NO_KEY');
        expect(fetcher.requests).toHaveLength(0);
    });

    it.each([
        [401, 'NEXUS_KEY_INVALID'],
        [404, 'NOT_FOUND'],
        [429, 'NEXUS_RATE_LIMITED'],
        [500, 'NEXUS_ERROR'],
        [403, 'NEXUS_ERROR'],
    ])('maps HTTP %i to %s', async (status, code) => {
        const { nexus } = setup({ [`${API}/1.json`]: () => json({ message: 'x' }, { status }) });
        expect(await codeOf(nexus.getMod('palworld', 1))).toBe(code);
    });

    it('maps 403 on download_link to NEXUS_PREMIUM_REQUIRED with guidance', async () => {
        const { nexus } = setup({ [`${API}/1/files/2/download_link.json`]: () => json({}, { status: 403 }) });
        const error = await nexus.getDownloadUrl('palworld', 1, 2).then(
            () => new AppError('INTERNAL', 'resolved'),
            (e: unknown) => e as AppError,
        );
        expect(error.code).toBe('NEXUS_PREMIUM_REQUIRED');
        expect(error.message).toContain('Mod manager download');
    });

    it('maps fetch failures to NETWORK and bad bodies to NEXUS_ERROR', async () => {
        const { nexus } = setup({
            [`${API}/1.json`]: () => {
                throw new TypeError('fetch failed');
            },
            [`${API}/2.json`]: () => json({ unexpected: true }),
        });
        expect(await codeOf(nexus.getMod('palworld', 1))).toBe('NETWORK');
        expect(await codeOf(nexus.getMod('palworld', 2))).toBe('NEXUS_ERROR');
    });

    it('rejects invalid slugs before any request', async () => {
        const { nexus, fetcher } = setup({});
        expect(await codeOf(nexus.getMod('../users', 1))).toBe('INVALID_ARGS');
        expect(fetcher.requests).toHaveLength(0);
    });
});

describe('api key and state', () => {
    it('validates before storing, and never exposes the key', async () => {
        const { nexus, secrets, emitted } = setup({}, { key: null });
        const state = await nexus.setApiKey(`  ${KEY}  `);
        expect(secrets.getNexusKey()).toBe(KEY);
        expect(state).toEqual({
            hasKey: true,
            account: { userId: 42, name: 'Tester', isPremium: false, isSupporter: true, avatarUrl: 'https://a/b.png' },
            rateLimits: { dailyRemaining: 19990, dailyLimit: 20000, hourlyRemaining: 499, hourlyLimit: 500 },
        });
        expect(emitted.some((e) => e.event === 'nexus.changed')).toBe(true);
        expect(JSON.stringify(emitted)).not.toContain(KEY);
        expect(JSON.stringify(state)).not.toContain('example.com');
    });

    it('does not store a rejected key', async () => {
        const { nexus, secrets } = setup({ '/v1/users/validate.json': () => json({}, { status: 401 }) }, { key: null });
        expect(await codeOf(nexus.setApiKey('bad-key-123'))).toBe('NEXUS_KEY_INVALID');
        expect(secrets.getNexusKey()).toBeNull();
    });

    it('clearApiKey removes the key and emits', async () => {
        const { nexus, secrets, emitted } = setup({});
        const state = nexus.clearApiKey();
        expect(state).toEqual({ hasKey: false, account: null, rateLimits: null });
        expect(secrets.getNexusKey()).toBeNull();
        expect(emitted.at(-1)).toEqual({ event: 'nexus.changed', payload: state });
    });

    it('validates a stored key lazily on first state() and emits the account', async () => {
        const { nexus, emitted, fetcher } = setup({});
        expect(fetcher.requests).toHaveLength(0);
        expect(nexus.state()).toMatchObject({ hasKey: true, account: null });
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(nexus.state().account?.name).toBe('Tester');
        expect(emitted.some((e) => e.event === 'nexus.changed')).toBe(true);
        expect(fetcher.count('/v1/users/validate.json')).toBe(1);
    });

    it('keeps hasKey on network failure at startup', async () => {
        const { nexus } = setup({
            '/v1/users/validate.json': () => {
                throw new TypeError('fetch failed');
            },
        });
        nexus.state();
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(nexus.state()).toEqual({ hasKey: true, account: null, rateLimits: null });
    });

    it('reads rate limits from any response and emits them (debounced)', async () => {
        const { nexus, emitted } = setup({ [`${API}/1.json`]: () => json(rawMod(1), { headers: { ...rl, 'x-rl-hourly-remaining': '10' } }) });
        await nexus.getMod('palworld', 1);
        expect(nexus.state().rateLimits?.hourlyRemaining).toBe(10);
        await new Promise((resolve) => setTimeout(resolve, 600));
        const last = emitted.filter((e) => e.event === 'nexus.changed').at(-1);
        expect(last?.payload).toMatchObject({ rateLimits: { hourlyRemaining: expect.any(Number) } });
    });
});

describe('cache', () => {
    it('honours the TTL and refresh', async () => {
        const { nexus, fetcher } = setup({ [`${API}/1.json`]: () => json(rawMod(1)) });
        const path = `${API}/1.json`;
        await nexus.getMod('palworld', 1);
        await nexus.getMod('palworld', 1);
        expect(fetcher.count(path)).toBe(1);
        await nexus.getMod('palworld', 1, { refresh: true });
        expect(fetcher.count(path)).toBe(2);
        clock += 23 * HOUR;
        await nexus.getMod('palworld', 1);
        expect(fetcher.count(path)).toBe(2);
        clock += 2 * HOUR;
        await nexus.getMod('palworld', 1);
        expect(fetcher.count(path)).toBe(3);
    });

    it('files expire after one hour', async () => {
        const { nexus, fetcher } = setup({ [`${API}/1/files.json`]: () => json({ files: [] }) });
        await nexus.getFiles('palworld', 1);
        clock += HOUR - 1;
        await nexus.getFiles('palworld', 1);
        clock += 2;
        await nexus.getFiles('palworld', 1);
        expect(fetcher.count(`${API}/1/files.json`)).toBe(2);
    });

    it('is scoped by game', async () => {
        const { nexus, fetcher } = setup({
            [`${API}/1.json`]: () => json(rawMod(1)),
            '/v1/games/skyrim/mods/1.json': () => json(rawMod(1, { name: 'Skyrim one' })),
        });
        await nexus.getMod('palworld', 1);
        expect((await nexus.getMod('skyrim', 1)).name).toBe('Skyrim one');
        expect(fetcher.requests.filter((r) => r.url.includes('/mods/1.json'))).toHaveLength(2);
    });

    it('serves stale data on network / rate-limit errors, but not on 404', async () => {
        let mode: 'ok' | 'down' | 'limited' | 'gone' = 'ok';
        const { nexus } = setup({
            [`${API}/1.json`]: () => {
                if (mode === 'down') throw new TypeError('fetch failed');
                if (mode === 'limited') return json({}, { status: 429 });
                if (mode === 'gone') return json({}, { status: 404 });
                return json(rawMod(1));
            },
        });
        await nexus.getMod('palworld', 1);
        clock += 48 * HOUR;
        mode = 'down';
        expect((await nexus.getMod('palworld', 1)).modId).toBe(1);
        mode = 'limited';
        expect((await nexus.getMod('palworld', 1, { refresh: true })).modId).toBe(1);
        mode = 'gone';
        expect(await codeOf(nexus.getMod('palworld', 1))).toBe('NOT_FOUND');
    });

    it('de-duplicates concurrent identical requests', async () => {
        let release: () => void = () => undefined;
        const gate = new Promise<void>((resolve) => (release = resolve));
        const { nexus, fetcher } = setup({
            [`${API}/1.json`]: async () => {
                await gate;
                return json(rawMod(1));
            },
        });
        const all = Promise.all([nexus.getMod('palworld', 1), nexus.getMod('palworld', 1), nexus.getMod('palworld', 1)]);
        release();
        expect((await all).map((m) => m.modId)).toEqual([1, 1, 1]);
        expect(fetcher.count(`${API}/1.json`)).toBe(1);
    });

    it('is bounded and persists without keys, emails or download links', async () => {
        const routes: Record<string, Route> = {
            [`${API}/1/files/2/download_link.json`]: () => json([{ URI: 'https://cdn.example/secret-link.zip' }]),
        };
        for (let id = 1; id <= 5; id++) routes[`${API}/${id}.json`] = () => json(rawMod(id, { key: KEY, email: 'x@example.com' }));
        const { nexus } = setup(routes, { service: { cacheMaxEntries: 3 } });
        nexus.state();
        await nexus.setApiKey(KEY);
        for (let id = 1; id <= 5; id++) await nexus.getMod('palworld', id);
        await nexus.getDownloadUrl('palworld', 1, 2);
        await nexus.flushCache();
        const text = await readFile(join(dir, 'nexus-cache.json'), 'utf8');
        const parsed = JSON.parse(text) as { entries: [string, unknown][] };
        expect(parsed.entries.map(([key]) => key)).toEqual(['palworld|mod|3', 'palworld|mod|4', 'palworld|mod|5']);
        expect(text).not.toContain(KEY);
        expect(text).not.toContain('example.com');
        expect(text).not.toContain('secret-link');
    });

    it('reloads the persisted cache in a new instance', async () => {
        const first = setup({ [`${API}/1.json`]: () => json(rawMod(1)) });
        await first.nexus.getMod('palworld', 1);
        await first.nexus.flushCache();
        const second = setup({ [`${API}/1.json`]: () => json(rawMod(1)) });
        await second.nexus.getMod('palworld', 1);
        expect(second.fetcher.count(`${API}/1.json`)).toBe(0);
    });
});

describe('search', () => {
    it('posts an unauthenticated GraphQL query and maps the result', async () => {
        const { nexus, fetcher } = setup({
            '/v2/graphql': () =>
                json({
                    data: {
                        mods: {
                            totalCount: 26,
                            nodes: [
                                {
                                    modId: 2034,
                                    name: 'UE4SS',
                                    summary: 's',
                                    version: '3.1.0',
                                    author: 'A',
                                    pictureUrl: 'https://img/x.png',
                                    downloads: 97658,
                                    endorsements: 1007,
                                    createdAt: '2025-01-01T16:24:45Z',
                                    updatedAt: '2025-06-28T10:12:54Z',
                                    adultContent: false,
                                    status: 'published',
                                    uploader: { name: 'U', memberId: 204648917 },
                                },
                                { name: 'no id' },
                            ],
                        },
                    },
                }),
        });
        const result = await nexus.search('palworld', ' ue4ss ', 20);
        expect(result.total).toBe(26);
        expect(result.mods).toEqual([
            {
                modId: 2034,
                gameSlug: 'palworld',
                name: 'UE4SS',
                summary: 's',
                description: null,
                pictureUrl: 'https://img/x.png',
                version: '3.1.0',
                author: 'A',
                uploaderName: 'U',
                uploaderProfileUrl: 'https://www.nexusmods.com/users/204648917',
                downloads: 97658,
                uniqueDownloads: 0,
                endorsements: 1007,
                createdAt: '2025-01-01T16:24:45.000Z',
                updatedAt: '2025-06-28T10:12:54.000Z',
                available: true,
                adult: false,
                url: 'https://www.nexusmods.com/palworld/mods/2034',
            },
        ]);
        const request = fetcher.requests[0];
        expect(request?.headers['apikey']).toBeUndefined();
        expect(JSON.parse(request?.body ?? '{}')).toMatchObject({ variables: { game: 'palworld', query: 'ue4ss', offset: 20, count: 20 } });
    });

    it('maps GraphQL errors to NEXUS_ERROR', async () => {
        const { nexus } = setup({ '/v2/graphql': () => json({ errors: [{ message: 'x' }] }) });
        expect(await codeOf(nexus.search('palworld', 'x'))).toBe('NEXUS_ERROR');
    });
});

describe('nxm links', () => {
    const future = () => Math.floor(clock / 1000) + 3600;
    const game = { id: 'palworld.steam.game', nexusSlug: 'palworld' } as ManagedGame;

    it('emits nxm.received with the matching game and keeps the key private', async () => {
        const { nexus, emitted } = setup({}, { games: [game] });
        nexus.receiveNxmUrl(`nxm://palworld/mods/2017/files/8213?key=SECRETKEY&expires=${future()}&user_id=1`);
        await new Promise((resolve) => setTimeout(resolve, 5));
        const event = emitted.find((e) => e.event === 'nxm.received');
        const request = event?.payload as NxmRequest;
        expect(request).toMatchObject({ gameSlug: 'palworld', modId: 2017, fileId: 8213, gameId: 'palworld.steam.game' });
        expect(JSON.stringify(nexus.pendingNxm())).not.toContain('SECRETKEY');
        expect(nexus.takeNxmToken(request.token)).toMatchObject({ key: 'SECRETKEY', modId: 2017 });
        expect(nexus.takeNxmToken(request.token)).toBeNull();
    });

    it('tolerates a failing game lookup and ignores invalid links', async () => {
        const { nexus, emitted } = setup({}, { findThrows: true });
        nexus.receiveNxmUrl('nxm://palworld/mods/x/files/1?key=a&expires=1');
        nexus.receiveNxmUrl(`nxm://palworld/mods/1/files/2?key=a&expires=${future()}`);
        await new Promise((resolve) => setTimeout(resolve, 5));
        const received = emitted.filter((e) => e.event === 'nxm.received');
        expect(received).toHaveLength(1);
        expect((received[0]?.payload as NxmRequest).gameId).toBeNull();
        nexus.dismissNxm((received[0]?.payload as NxmRequest).token);
        expect(nexus.pendingNxm()).toEqual([]);
    });

    describe('for a mod loader release', () => {
        const loaderGame = (key: string, variants: GameDefinition['variants']): GameDefinition =>
            ({ key, name: key, nexusSlug: key, variants, description: null, source: 'builtin', art: { card: null, backgrounds: [] }, defaultThemeId: null, themeVars: null }) as GameDefinition;
        const dnaSpec = { kind: 'dna' as const, required: false, sources: [{ type: 'github' as const, repo: 'a/b' }, { type: 'nexus' as const, game: 'site', modId: 42 }], patches: {}, settings: {} };
        const catalog = [
            loaderGame('stellarblade', { game: { platforms: {}, modloaders: [dnaSpec] } }),
            loaderGame('palworld', { game: { platforms: {}, modloaders: [{ ...dnaSpec, kind: 'ue4ss', sources: [{ type: 'nexus', game: 'palworld', modId: 7 }] }] } }),
        ];
        const status = (kind: 'ue4ss' | 'dna') => ({ kind, state: 'notInstalled', required: false, installedVersion: null, installedFrom: null, external: false, needsNexusLink: true, nexusUrl: null }) as const;
        const managed = [
            { id: 'palworld.steam.game', nexusSlug: 'palworld', valid: true, modloaders: [status('ue4ss')] },
            { id: 'stellar-blade.steam.demo', nexusSlug: 'stellarblade', valid: true, modloaders: [status('dna')] },
            { id: 'stellar-blade.steam.game', nexusSlug: 'stellarblade', valid: true, modloaders: [status('dna')] },
        ] as ManagedGame[];

        const receive = async (url: string, opts: Parameters<typeof setup>[1]) => {
            const { nexus, emitted } = setup({}, opts);
            nexus.receiveNxmUrl(url);
            await new Promise((resolve) => setTimeout(resolve, 5));
            return emitted.find((e) => e.event === 'nxm.received')?.payload as NxmRequest;
        };

        it('marks the link with the loader and picks the active game when it supports that loader', async () => {
            const url = `nxm://site/mods/42/files/5?key=K&expires=${future()}`;
            expect(await receive(url, { games: managed, catalog, activeGameId: 'stellar-blade.steam.game' })).toMatchObject({
                gameSlug: 'site',
                modId: 42,
                fileId: 5,
                modloaderKind: 'dna',
                gameId: 'stellar-blade.steam.game',
            });
            // The active game has no DNA: the first managed game that does.
            expect(await receive(url, { games: managed, catalog, activeGameId: 'palworld.steam.game' })).toMatchObject({ modloaderKind: 'dna', gameId: 'stellar-blade.steam.demo' });
            expect(await receive(url, { games: [managed[0]!], catalog })).toMatchObject({ modloaderKind: 'dna', gameId: null });
        });

        it('leaves other links as mod downloads', async () => {
            expect(await receive(`nxm://site/mods/43/files/5?key=K&expires=${future()}`, { games: managed, catalog })).toMatchObject({ modloaderKind: null, gameId: null });
            expect(await receive(`nxm://palworld/mods/2017/files/1?key=K&expires=${future()}`, { games: managed, catalog })).toMatchObject({ modloaderKind: null, gameId: 'palworld.steam.game' });
            expect(await receive(`nxm://palworld/mods/7/files/1?key=K&expires=${future()}`, { games: managed, catalog })).toMatchObject({ modloaderKind: 'ue4ss', gameId: 'palworld.steam.game' });
        });
    });
});
