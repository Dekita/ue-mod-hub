/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/nexus/service.test.ts
* 
* Tests for the Nexus service: requests, errors, API key state, caching, search and nxm links.
* 
*/
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '@shared/errors';
import type { GameDefinition, ManagedGame, NxmRequest } from '@shared/types';
import { createNexusServiceImpl } from './service';
import type { NexusOptions, NexusServiceImpl } from './service';
import { fakeCore, fakeFetch, json } from './testing/fakes';
import type { Route } from './testing/fakes';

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
        linkRetryDelaysMs: [0, 0],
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
            thumbnailUrl: null,
            blurredThumbnailUrl: null,
            category: null,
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

    it('lists what is inside a file from either Nexus format, and only from Nexus', async () => {
        const UUID = '72/4f/3e/724f3e98-fdea-4df3-b026-ae50b112f9ae';
        const files = [
            { file_id: 1, name: 'New upload' },
            { file_id: 2, name: 'Old upload', content_preview_link: 'https://file-metadata.nexusmods.com/file/production-nexus-files-s3-meta/6063/5/old.zip.json' },
            { file_id: 3, name: 'Elsewhere', content_preview_link: 'https://example.com/file/other.zip.json' },
            { file_id: 4, name: 'Nothing listed' },
        ];
        const graphql: Route = (request) =>
            request.body?.includes('game(')
                ? json({ data: { game: { id: 6063 } } })
                : json({ data: { modFiles: [{ fileId: 1, uri: UUID }, { fileId: 2, uri: 'old.zip' }, { fileId: 4, uri: 'gone.zip' }] } });
        const { nexus, fetcher } = setup({
            [`${API}/5/files.json`]: () => json({ files }),
            '/v2/graphql': graphql,
            [`/${UUID}`]: () => json({ version: 1, archive: { size: 9 }, files: [{ file_path: 'ue4ss\\Mods\\a.lua', file_size: 12, file_hashes: {} }, { file_path: 'dwmapi.dll', file_size: 61952 }] }),
            '/file/production-nexus-files-s3-meta/6063/5/old.zip.json': () => json({ name: '', children: [{ name: 'Pal', children: [{ name: 'x.pak', size: '2 kB' }] }] }),
        });
        expect(await nexus.fileContents('palworld', 5, 1)).toEqual({
            entries: [
                { path: 'ue4ss/Mods/a.lua', isDirectory: false, sizeBytes: 12 },
                { path: 'dwmapi.dll', isDirectory: false, sizeBytes: 61952 },
            ],
            truncated: false,
        });
        expect(await nexus.fileContents('palworld', 5, 2)).toEqual({
            entries: [
                { path: 'Pal/', isDirectory: true, sizeBytes: 0 },
                { path: 'Pal/x.pak', isDirectory: false, sizeBytes: 2048 },
            ],
            truncated: false,
        });
        expect(await nexus.fileContents('palworld', 5, 3)).toBeNull();
        expect(await nexus.fileContents('palworld', 5, 4)).toBeNull();
        expect(fetcher.requests.some((r) => r.url.includes('example.com'))).toBe(false);
        // The game id is looked up once; the file list is cached; only Nexus API calls carry the key.
        expect(fetcher.requests.filter((r) => r.body?.includes('game('))).toHaveLength(1);
        expect(fetcher.requests.filter((r) => r.url.endsWith('/5/files.json'))).toHaveLength(1);
        expect(fetcher.requests.find((r) => r.url.endsWith('/v2/graphql'))?.headers.apikey).toBe(KEY);
        expect(fetcher.requests.find((r) => r.url.includes('mod-file-manifests'))?.headers.apikey).toBeUndefined();
    });

    it('still finds the manifest without a key', async () => {
        const UUID = '80/7e/58/807e5836-15be-4dcd-a4e4-85385be0b540';
        const { nexus, fetcher } = setup(
            {
                '/v2/graphql': (request) => (request.body?.includes('game(') ? json({ data: { game: { id: 6063 } } }) : json({ data: { modFiles: [{ fileId: 1, uri: UUID }] } })),
                [`/${UUID}`]: () => json({ files: [{ file_path: 'a.pak', file_size: 1 }] }),
            },
            { key: null },
        );
        expect((await nexus.fileContents('palworld', 5, 1))?.entries).toEqual([{ path: 'a.pak', isDirectory: false, sizeBytes: 1 }]);
        expect(fetcher.requests.some((r) => r.url.includes('/files.json'))).toBe(false);
    });

    it('derives thumbnails from a staticdelivery picture', async () => {
        const picture = 'https://staticdelivery.nexusmods.com/mods/6063/images/336/336-1706999550-525025725.png';
        const { nexus } = setup({ [`${API}/336.json`]: () => json(rawMod(336, { picture_url: picture })) });
        expect(await nexus.getMod('palworld', 336)).toMatchObject({
            pictureUrl: picture,
            thumbnailUrl: 'https://staticdelivery.nexusmods.com/mods/6063/images/thumbnails/336/336-1706999550-525025725.png',
            blurredThumbnailUrl: 'https://images.nexusmods.com/mod-images/6063/tb/med/33/336/336-1706999550-525025725.png',
        });
    });

    it('loads tracked mods for the game only', async () => {
        const { nexus, fetcher } = setup({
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
        expect((await nexus.tracked('palworld')).map((m) => m.modId)).toEqual([1, 3]);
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

    it('asks again when Nexus answers a download link with 404, then gives up with advice', async () => {
        let calls = 0;
        const flaky = setup({
            [`${API}/5/files/7/download_link.json`]: () => (++calls < 3 ? json({}, { status: 404 }) : json([{ name: 'CDN', short_name: 'cdn', URI: 'https://cdn.example/f.zip' }])),
        });
        expect(await flaky.nexus.getDownloadUrl('palworld', 5, 7)).toBe('https://cdn.example/f.zip');
        expect(calls).toBe(3);

        const gone = setup({ [`${API}/5/files/8/download_link.json`]: () => json({}, { status: 404 }) });
        const error = await gone.nexus.getDownloadUrl('palworld', 5, 8).then(
            () => new AppError('INTERNAL', 'resolved'),
            (e: unknown) => e as AppError,
        );
        expect(error.code).toBe('NOT_FOUND');
        expect(error.message).toContain('Try again in a minute');
        expect(gone.fetcher.requests.filter((r) => r.url.includes('download_link'))).toHaveLength(3);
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

    it('lets the proxy not being in place through as it is, instead of blaming the connection', async () => {
        const refused = () => {
            throw new AppError('NETWORK', 'The proxy from the options could not be set up, so nothing was sent.');
        };
        const { nexus } = setup({ [`${API}/1.json`]: refused, '/v3/mods/search': refused });
        await expect(nexus.getMod('palworld', 1)).rejects.toThrow(/proxy from the options/);
        await expect(nexus.browse('palworld', { sort: 'new', period: 'all' })).rejects.toThrow(/proxy from the options/);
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

    it('validates again later when Nexus answered with a 429 or 5xx at start-up, backing off', async () => {
        for (const status of [429, 503]) {
            let fail = true;
            const { nexus, fetcher } = setup({ '/v1/users/validate.json': () => (fail ? json({}, { status }) : json({ ...validateBody, is_premium: true })) });
            const validations = () => fetcher.count('/v1/users/validate.json');
            const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
            nexus.state();
            await settle();
            expect(nexus.state()).toMatchObject({ hasKey: true, account: null });
            expect(validations()).toBe(1);
            // not hammered: nothing before the first wait is over
            clock += 14_000;
            nexus.state();
            await settle();
            expect(validations()).toBe(1);
            clock += 2_000;
            nexus.state();
            await settle();
            expect(validations()).toBe(2);
            // the wait doubles after a second failure
            clock += 16_000;
            nexus.state();
            await settle();
            expect(validations()).toBe(2);
            fail = false;
            clock += 15_000;
            nexus.state();
            await settle();
            expect(validations()).toBe(3);
            expect(nexus.state().account).toMatchObject({ isPremium: true });
        }
    });

    it('does not validate a rejected key again', async () => {
        const { nexus, fetcher } = setup({ '/v1/users/validate.json': () => json({}, { status: 401 }) });
        nexus.state();
        await new Promise((resolve) => setTimeout(resolve, 10));
        clock += HOUR;
        nexus.state();
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(fetcher.count('/v1/users/validate.json')).toBe(1);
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

    it('writes the cache through unique temp files, so overlapping flushes never collide', async () => {
        const { nexus } = setup({ [`${API}/1.json`]: () => json(rawMod(1)) });
        await nexus.getMod('palworld', 1);
        await Promise.all([nexus.flushCache(), nexus.flushCache()]);
        expect((await readdir(dir)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
        expect(JSON.parse(await readFile(join(dir, 'nexus-cache.json'), 'utf8')).entries).toHaveLength(1);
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

const THUMB = 'https://staticdelivery.nexusmods.com/mods/6063/images/thumbnails/336/336-1-2.png';
const summary = (id: number, extra: Record<string, unknown> = {}) => ({
    id: String(26040386715648 + id),
    game_scoped_id: String(id),
    game: { id: '6063', domain_name: 'palworld', name: 'Palworld' },
    name: `Mod ${id}`,
    summary: 's',
    version: '0.87',
    author: { id: '7284929', name: 'Zac' },
    category: { id: '4', name: 'Utilities' },
    thumbnail_url: THUMB,
    blurred_thumbnail_url: 'https://images.nexusmods.com/mod-images/6063/tb/med/33/336/336-1-2.png',
    endorsements: 7973,
    downloads: 612059,
    unique_downloads: 339348,
    created_at: '2024-02-01T21:03:24Z',
    updated_at: '2026-09-23T21:15:09Z',
    adult: false,
    supports_vortex: true,
    ...extra,
});
const image = (file: string, title = '') => ({
    url: `https://staticdelivery.nexusmods.com/mods/6063/images/336/${file}`,
    thumbnail_url: `https://staticdelivery.nexusmods.com/mods/6063/images/thumbnails/336/${file}`,
    large_thumbnail_url: `https://images.nexusmods.com/mod-images/6063/t/large/33/336/${file}`,
    blurred_thumbnail_url: `https://images.nexusmods.com/mod-images/6063/tb/med/33/336/${file}`,
    blurred_large_thumbnail_url: `https://images.nexusmods.com/mod-images/6063/tb/large/33/336/${file}`,
    id: '1',
    title,
});

describe('browse (API v3)', () => {
    it('posts a search with the key and maps the page', async () => {
        const { nexus, fetcher } = setup({
            '/v3/mods/search': () =>
                json({
                    data: { mods: [summary(336), summary(16, { thumbnail_url: 'https://evil.example/x.png', adult: true }), { name: 'no id' }] },
                    meta: { type: 'cursor', page_size: 20, next_cursor: 'abc', total_count: 3629 },
                }),
        });
        const page = await nexus.browse('palworld', { query: ' pal  analyzer ', sort: 'endorsements', period: '7', cursor: 'prev' });
        expect(page.total).toBe(3629);
        expect(page.nextCursor).toBe('abc');
        expect(page.mods).toHaveLength(2);
        expect(page.mods[0]).toMatchObject({
            modId: 336,
            name: 'Mod 336',
            thumbnailUrl: THUMB,
            pictureUrl: 'https://staticdelivery.nexusmods.com/mods/6063/images/336/336-1-2.png',
            category: 'Utilities',
            author: 'Zac',
            uploaderProfileUrl: 'https://www.nexusmods.com/users/7284929',
            endorsements: 7973,
            uniqueDownloads: 339348,
            url: 'https://www.nexusmods.com/palworld/mods/336',
        });
        // Pictures off Nexus hosts are dropped.
        expect(page.mods[1]).toMatchObject({ modId: 16, thumbnailUrl: null, pictureUrl: null, adult: true });

        const request = fetcher.requests.find((r) => r.url.endsWith('/v3/mods/search'));
        // With a key, Nexus applies the user's own adult-content preference.
        expect(request?.headers['apikey']).toBe(KEY);
        expect(JSON.parse(request?.body ?? '{}')).toEqual({
            query: 'pal  analyzer',
            filters: { games: ['palworld'], created_at: { gte: new Date(Math.floor(clock / HOUR) * HOUR - 7 * 24 * HOUR).toISOString().replace('.000Z', 'Z') } },
            sort: { field: 'endorsements', direction: 'desc' },
            pagination: { type: 'cursor', page_size: 20, cursor: 'prev' },
        });
    });

    it('filters by update time when sorted by updates, and drops short queries', async () => {
        const { nexus, fetcher } = setup({ '/v3/mods/search': () => json({ data: { mods: [] }, meta: { next_cursor: 'x', total_count: 0 } }) });
        const page = await nexus.browse('palworld', { query: ' a ', sort: 'updated', period: '28' });
        expect(page).toEqual({ mods: [], total: 0, nextCursor: null });
        const body = JSON.parse(fetcher.requests[0]?.body ?? '{}') as Record<string, unknown>;
        expect(body['query']).toBeUndefined();
        expect(body['filters']).toHaveProperty('updated_at');
    });

    it('reports a refused cursor, rate limits and bad bodies', async () => {
        const status = (code: number) => () => json({ title: 'x' }, { status: code });
        expect(await codeOf(setup({ '/v3/mods/search': status(422) }).nexus.browse('palworld', { sort: 'new', period: 'all', cursor: 'old' }))).toBe('NEXUS_CURSOR_EXPIRED');
        expect(await codeOf(setup({ '/v3/mods/search': status(422) }).nexus.browse('palworld', { sort: 'new', period: 'all' }))).toBe('NEXUS_ERROR');
        expect(await codeOf(setup({ '/v3/mods/search': status(429) }).nexus.browse('palworld', { sort: 'new', period: 'all' }))).toBe('NEXUS_RATE_LIMITED');
        expect(await codeOf(setup({ '/v3/mods/search': () => json({ nope: 1 }) }).nexus.browse('palworld', { sort: 'new', period: 'all' }))).toBe('NEXUS_ERROR');
    });

    it('works without an API key, sent anonymously', async () => {
        const { nexus, fetcher } = setup({ '/v3/mods/search': () => json({ data: { mods: [summary(1)] }, meta: { total_count: 1 } }) }, { key: null });
        expect((await nexus.browse('palworld', { sort: 'downloads', period: 'all' })).mods).toHaveLength(1);
        expect(fetcher.requests[0]?.headers['apikey']).toBeUndefined();
    });

    it('retries anonymously once when Nexus rejects the key', async () => {
        const { nexus, fetcher } = setup({
            '/v3/mods/search': (request) =>
                request.headers['apikey'] ? json({ title: 'Unauthorized' }, { status: 401 }) : json({ data: { mods: [summary(1)] }, meta: { total_count: 1 } }),
        });
        expect((await nexus.browse('palworld', { sort: 'downloads', period: 'all' })).mods).toHaveLength(1);
        const searches = fetcher.requests.filter((r) => r.url.endsWith('/v3/mods/search'));
        expect(searches.map((r) => r.headers['apikey'] ?? null)).toEqual([KEY, null]);
    });

    it('reads rate limits from keyed responses', async () => {
        const { nexus } = setup({ '/v3/mods/search': () => json({ data: { mods: [] }, meta: { total_count: 0 } }, { headers: { ...rl, 'x-rl-hourly-remaining': '7' } }) });
        await nexus.browse('palworld', { sort: 'new', period: 'all' });
        expect(nexus.state().rateLimits?.hourlyRemaining).toBe(7);
    });
});

describe('media (API v3)', () => {
    it('puts the primary picture first, pairs comparisons and keeps tags', async () => {
        const { nexus, fetcher } = setup({
            '/v3/games/palworld/mods/336': () =>
                json({
                    data: {
                        category: { name: 'Utilities' },
                        tags: [{ name: 'QoL' }, { name: 'QoL' }, { name: ' UE4SS ' }],
                        primary_image: image('main.png'),
                        gallery_images: [image('after.jpg', '[compare:1640:mods/6063/images/336/before.jpg] Night lighting'), image('x.png'), { url: 'http://insecure/x.png' }],
                    },
                }),
        });
        const media = await nexus.media('palworld', 336);
        expect(media.tags).toEqual(['QoL', 'UE4SS']);
        expect(media.category).toBe('Utilities');
        expect(media.gallery.map((g) => g.url.split('/').pop())).toEqual(['main.png', 'after.jpg', 'x.png']);
        expect(media.gallery[1]).toMatchObject({ title: 'Night lighting', before: { url: 'https://staticdelivery.nexusmods.com/mods/6063/images/336/before.jpg', blurredLargeUrl: 'https://images.nexusmods.com/mod-images/6063/tb/large/33/336/before.jpg' } });
        expect(media.gallery[0]?.before).toBeNull();
        expect(fetcher.requests[0]?.headers['apikey']).toBe(KEY);
    });

    it('does not repeat a primary picture the gallery already has', async () => {
        const { nexus } = setup({ '/v3/games/palworld/mods/336': () => json({ data: { primary_image: image('a.png'), gallery_images: [image('b.png'), image('a.png')] } }) });
        expect((await nexus.media('palworld', 336)).gallery.map((g) => g.url.split('/').pop())).toEqual(['b.png', 'a.png']);
    });

    it('returns an empty gallery for withheld mods', async () => {
        const { nexus } = setup({ '/v3/games/palworld/mods/9': () => json({ title: 'x' }, { status: 451 }) });
        expect(await nexus.media('palworld', 9)).toEqual({ gallery: [], tags: [], category: null, details: null });
    });

    it('maps the mod details so they show without a key', async () => {
        const { nexus } = setup(
            {
                '/v3/games/palworld/mods/336': () =>
                    json({
                        data: {
                            game_scoped_id: '336',
                            name: 'Pal Analyzer',
                            description: '[b]hi[/b]',
                            version: '0.87',
                            author: 'Zac',
                            adult_content: false,
                            status: 'published',
                            uploader: { id: '7284929', name: 'ThisIsZac' },
                            stats: { downloads: 10, unique_downloads: 5, endorsements: 3 },
                            primary_image: image('main.png'),
                        },
                    }),
            },
            { key: null },
        );
        expect((await nexus.media('palworld', 336)).details).toMatchObject({
            modId: 336,
            name: 'Pal Analyzer',
            description: '[b]hi[/b]',
            uploaderName: 'ThisIsZac',
            downloads: 10,
            endorsements: 3,
            available: true,
            thumbnailUrl: 'https://staticdelivery.nexusmods.com/mods/6063/images/thumbnails/336/main.png',
            url: 'https://www.nexusmods.com/palworld/mods/336',
        });
    });
});

describe('nxm links', () => {
    const future = () => Math.floor(clock / 1000) + 3600;
    const game = { id: 'palworld.steam.game', nexusSlug: 'palworld', modloaders: [] as ManagedGame['modloaders'] } as ManagedGame;

    it('emits nxm.received with the matching game and keeps the key private', async () => {
        const { nexus, emitted } = setup({}, { games: [game] });
        nexus.receiveNxmUrl(`nxm://palworld/mods/2017/files/8213?key=SECRETKEY&expires=${future()}&user_id=1`);
        await new Promise((resolve) => setTimeout(resolve, 5));
        const event = emitted.find((e) => e.event === 'nxm.received');
        const request = event?.payload as NxmRequest;
        expect(request).toMatchObject({ gameSlug: 'palworld', modId: 2017, fileId: 8213, gameId: 'palworld.steam.game' });
        expect(JSON.stringify(nexus.pendingNxm())).not.toContain('SECRETKEY');
        expect(nexus.nxmGrant(request.token)).toMatchObject({ key: 'SECRETKEY', modId: 2017 });
        // Looking at the key does not use the link up.
        expect(nexus.pendingNxm()).toEqual([request]);
    });

    describe('while and after a download', () => {
        const LINK = `${API}/2017/files/8213/download_link.json`;
        const received = (emitted: { event: string; payload: unknown }[]) => emitted.filter((e) => e.event === 'nxm.received').map((e) => e.payload as NxmRequest);
        const receive = async (routes: Record<string, Route> = {}) => {
            const made = setup(routes, { games: [game] });
            made.nexus.receiveNxmUrl(`nxm://palworld/mods/2017/files/8213?key=SECRETKEY&expires=${future()}`);
            await new Promise((resolve) => setTimeout(resolve, 5));
            return { ...made, request: received(made.emitted)[0] as NxmRequest };
        };

        it('is not listed while it downloads, and is listed and announced again when the download failed', async () => {
            const { nexus, emitted, request } = await receive();
            nexus.nxmStarted(request.token);
            expect(nexus.pendingNxm()).toEqual([]);
            nexus.nxmFailed(request.token, new AppError('NETWORK', 'download failed'));
            expect(nexus.pendingNxm()).toEqual([request]);
            expect(received(emitted)).toEqual([request, request]);
            // The same key again.
            expect(nexus.nxmGrant(request.token)).toMatchObject({ key: 'SECRETKEY' });
        });

        it('is not announced a second time while it downloads, and keeps its one prompt when clicked again before', async () => {
            const { nexus, emitted, request } = await receive();
            const again = `nxm://palworld/mods/2017/files/8213?key=NEWERKEY&expires=${future() + 60}`;
            nexus.receiveNxmUrl(again);
            await new Promise((resolve) => setTimeout(resolve, 5));
            // the same token: the renderer, which knows requests by token, shows one prompt
            expect(received(emitted).map((r) => r.token)).toEqual([request.token, request.token]);
            expect(nexus.pendingNxm()).toHaveLength(1);
            expect(nexus.nxmGrant(request.token)).toMatchObject({ key: 'NEWERKEY' });

            nexus.nxmStarted(request.token);
            nexus.receiveNxmUrl(again);
            await new Promise((resolve) => setTimeout(resolve, 5));
            expect(received(emitted)).toHaveLength(2);
            expect(nexus.pendingNxm()).toEqual([]);
        });

        it('is gone once its download succeeded', async () => {
            const { nexus, emitted, request } = await receive();
            nexus.nxmStarted(request.token);
            nexus.nxmUsed(request.token);
            expect(nexus.pendingNxm()).toEqual([]);
            expect(nexus.nxmGrant(request.token)).toBeNull();
            // A late failure report brings nothing back.
            nexus.nxmFailed(request.token, new AppError('IO', 'late'));
            expect(received(emitted)).toHaveLength(1);
        });

        it('is not offered again when the user stopped the download', async () => {
            const { nexus, emitted, request } = await receive();
            nexus.nxmStarted(request.token);
            nexus.nxmFailed(request.token, new AppError('CANCELLED', 'Cancelled'));
            expect(nexus.pendingNxm()).toEqual([]);
            expect(nexus.nxmGrant(request.token)).toBeNull();
            expect(received(emitted)).toHaveLength(1);
        });

        it('is dropped once expired, also when its download fails after that', async () => {
            const { nexus, emitted, request } = await receive();
            nexus.nxmStarted(request.token);
            clock += 2 * HOUR;
            nexus.nxmFailed(request.token, new AppError('NETWORK', 'download failed'));
            expect(nexus.pendingNxm()).toEqual([]);
            expect(received(emitted)).toHaveLength(1);
        });

        it('is dropped when Nexus refuses its key, which is asked for once and reported as it is', async () => {
            const { nexus, fetcher, emitted, request } = await receive({ [LINK]: () => json({}, { status: 403 }) });
            const grant = nexus.nxmGrant(request.token);
            nexus.nxmStarted(request.token);
            const error = await nexus.getDownloadUrl('palworld', 2017, 8213, { key: grant?.key ?? '', expires: grant?.expires ?? 0 }).then(
                () => new AppError('INTERNAL', 'resolved'),
                (e: unknown) => e as AppError,
            );
            expect(error.message).toContain('Click "Mod manager download" on the site again');
            expect(fetcher.requests.filter((r) => r.url.includes('download_link'))).toHaveLength(1);
            // The failed download finds no link to offer again: no prompt that could only fail the same way.
            nexus.nxmFailed(request.token, error);
            expect(nexus.pendingNxm()).toEqual([]);
            expect(received(emitted)).toHaveLength(1);
        });

        it('stays usable when the link request fails for another reason', async () => {
            const { nexus, request } = await receive({ [LINK]: () => json({}, { status: 500 }) });
            nexus.nxmStarted(request.token);
            const failure = await nexus.getDownloadUrl('palworld', 2017, 8213, { key: 'SECRETKEY', expires: future() }).catch((e: unknown) => e);
            nexus.nxmFailed(request.token, failure);
            expect(nexus.pendingNxm()).toEqual([request]);
        });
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
            ({ key, name: key, nexusSlug: key, variants, description: null, source: 'builtin', art: { card: null, backgrounds: [] }, themeVars: null }) as GameDefinition;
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
