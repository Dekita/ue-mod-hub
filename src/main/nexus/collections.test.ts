/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/nexus/collections.test.ts
*
* Tests for collections on Nexus Mods: the browse list and one revision as the app reads them from
* faked GraphQL answers, what is asked for, what is remembered, and how a changed or broken answer
* is reported. Also a collection's nxm link arriving at the service. Nothing here talks to Nexus.
*
*/
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ManagedGame, NxmRequest } from '@shared/types';
import { NexusCollections, browseVariables, collectionPageUrl } from './collections';
import { createNexusServiceImpl } from './service';
import { fakeCore, fakeFetch, json } from './testing/fakes';
import type { Route } from './testing/fakes';

const GRAPHQL = '/v2/graphql';
const headers = (key?: string) => () => (key ? { apikey: key } : ({} as Record<string, string>));

const node = (slug: string, over: Record<string, unknown> = {}) => ({
    id: 1,
    slug,
    name: `Pack ${slug}`,
    summary: 'A few mods<br>that go together &amp; work.',
    endorsements: 120,
    totalDownloads: 4500,
    category: { name: 'Gameplay' },
    game: { domainName: 'palworld' },
    user: { name: 'Curator' },
    tileImage: { url: 'https://media.nexusmods.com/a/tile.webp', thumbnailUrl: 'https://media.nexusmods.com/a/tile-med.webp' },
    latestPublishedRevision: { revisionNumber: 3, adultContent: false, modCount: 12, totalSize: '52428800', updatedAt: '2026-05-01T10:00:00Z' },
    ...over,
});

const modFile = (modId: number, fileId: number, over: Record<string, unknown> = {}) => ({
    fileId,
    optional: false,
    updatePolicy: 'EXACT',
    file: { fileId, modId, name: `File ${fileId}`, version: '1.2', size: 2048, mod: { modId, name: `Mod ${modId}`, summary: 's', author: 'a', version: '1.0', adultContent: false, game: { domainName: 'palworld' } } },
    ...over,
});

const revision = (over: Record<string, unknown> = {}) => ({
    id: 77,
    revisionNumber: 3,
    adultContent: false,
    revisionStatus: 'published',
    modCount: 4,
    totalSize: 9_000_000,
    collection: {
        id: 5,
        slug: 'abc123',
        name: 'Cozy Pack',
        summary: 'Everything cozy.',
        endorsements: 9,
        totalDownloads: 99,
        game: { id: 1, domainName: 'palworld', name: 'Palworld' },
        user: { name: 'Curator', memberId: 4 },
        tileImage: { url: 'https://media.nexusmods.com/a/tile.webp' },
        latestPublishedRevision: { revisionNumber: 5 },
    },
    externalResources: [],
    modFiles: [modFile(1, 11), modFile(2, 21, { optional: true })],
    ...over,
});

const answering = (body: unknown, init?: { status?: number }): Route => () => json(body, init);
const bodyOf = (request: { body: string | null }) => JSON.parse(request.body ?? '{}') as { query: string; variables: Record<string, unknown> };

describe('browsing collections', () => {
    it('asks for the game’s listed collections in the chosen order, a page at a time', async () => {
        const fetch = fakeFetch({ [GRAPHQL]: answering({ data: { collectionsV2: { totalCount: 45, nodes: [node('a1'), node('b2')] } } }) });
        const collections = new NexusCollections(fetch.impl, headers('KEY'));
        const page = await collections.browse('palworld', { sort: 'updated', offset: 20 });
        const sent = bodyOf(fetch.requests[0]!);
        expect(sent.query).toContain('collectionsV2(');
        expect(sent.variables).toEqual({
            count: 20,
            offset: 20,
            filter: { op: 'AND', gameDomain: [{ op: 'EQUALS', value: 'palworld' }], collectionStatus: [{ op: 'EQUALS', value: 'listed' }] },
            sort: [{ updatedAt: { direction: 'DESC' } }],
        });
        expect(fetch.requests[0]).toMatchObject({ method: 'POST', headers: { apikey: 'KEY' } });
        expect(page.total).toBe(45);
        expect(page.nextOffset).toBe(40);
        expect(page.collections[0]).toEqual({
            slug: 'a1',
            gameSlug: 'palworld',
            name: 'Pack a1',
            summary: 'A few mods that go together & work.',
            author: 'Curator',
            category: 'Gameplay',
            endorsements: 120,
            downloads: 4500,
            tileUrl: 'https://media.nexusmods.com/a/tile.webp',
            thumbnailUrl: 'https://media.nexusmods.com/a/tile-med.webp',
            revision: 3,
            modCount: 12,
            sizeBytes: 52_428_800,
            updatedAt: '2026-05-01T10:00:00.000Z',
            adult: false,
            url: 'https://www.nexusmods.com/games/palworld/collections/a1',
        });
    });

    it('searches with the words, and leaves adult collections out without a key', () => {
        expect(browseVariables('palworld', { sort: 'endorsements', search: '  cozy base ' }, false)).toEqual({
            count: 20,
            offset: 0,
            filter: {
                op: 'AND',
                gameDomain: [{ op: 'EQUALS', value: 'palworld' }],
                collectionStatus: [{ op: 'EQUALS', value: 'listed' }],
                adultContent: [{ op: 'EQUALS', value: false }],
                generalSearch: [{ op: 'WILDCARD', value: 'cozy base' }],
            },
            sort: [{ endorsements: { direction: 'DESC' } }],
        });
        // One letter is not a search; most downloaded sorts by downloads.
        const plain = browseVariables('palworld', { sort: 'downloads', search: 'a' }, true);
        expect(plain.filter).not.toHaveProperty('generalSearch');
        expect(plain.filter).not.toHaveProperty('adultContent');
        expect(plain.sort).toEqual([{ downloads: { direction: 'DESC' } }]);
    });

    it('ends the list on the last page, and remembers a page for a few minutes', async () => {
        let now = 1_000_000;
        const fetch = fakeFetch({ [GRAPHQL]: answering({ data: { collectionsV2: { totalCount: 2, nodes: [node('a1'), node('b2')] } } }) });
        const collections = new NexusCollections(fetch.impl, headers(), () => now);
        expect((await collections.browse('palworld', { sort: 'endorsements' })).nextOffset).toBeNull();
        await collections.browse('palworld', { sort: 'endorsements' });
        expect(fetch.count(GRAPHQL)).toBe(1);
        // Another order is another question.
        await collections.browse('palworld', { sort: 'downloads' });
        expect(fetch.count(GRAPHQL)).toBe(2);
        now += 6 * 60_000;
        await collections.browse('palworld', { sort: 'endorsements' });
        expect(fetch.count(GRAPHQL)).toBe(3);
    });

    it('drops a malformed collection and pictures that are not on Nexus Mods, without failing the list', async () => {
        const nodes = [node('ok1'), { name: 'no slug' }, node('pic', { tileImage: { url: 'https://evil.example/x.png', thumbnailUrl: 'http://media.nexusmods.com/x.png' }, endorsements: 'many', latestPublishedRevision: null })];
        const fetch = fakeFetch({ [GRAPHQL]: answering({ data: { collectionsV2: { totalCount: 3, nodes } } }) });
        const page = await new NexusCollections(fetch.impl, headers()).browse('palworld', { sort: 'endorsements' });
        expect(page.collections.map((c) => c.slug)).toEqual(['ok1', 'pic']);
        expect(page.collections[1]).toMatchObject({ tileUrl: null, thumbnailUrl: null, endorsements: 0, revision: null, modCount: 0, adult: false });
    });

    it('says so plainly when the answer has another shape, the request fails or the limit is reached', async () => {
        const of = (route: Route) => new NexusCollections(fakeFetch({ [GRAPHQL]: route }).impl, headers());
        await expect(of(answering({ data: { collections: [] } })).browse('palworld', { sort: 'endorsements' })).rejects.toMatchObject({ code: 'NEXUS_ERROR', message: expect.stringContaining('may have changed') });
        await expect(of(answering({ message: 'boom' }, { status: 500 })).browse('palworld', { sort: 'endorsements' })).rejects.toMatchObject({ code: 'NEXUS_ERROR', message: expect.stringContaining('HTTP 500') });
        await expect(of(answering({}, { status: 429 })).browse('palworld', { sort: 'endorsements' })).rejects.toMatchObject({ code: 'NEXUS_RATE_LIMITED' });
        await expect(of(() => new Response('<html>', { status: 200 })).browse('palworld', { sort: 'endorsements' })).rejects.toMatchObject({ code: 'NEXUS_ERROR' });
        await expect(of(answering({})).browse('palworld', { sort: 'endorsements', offset: -1 })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    });
});

describe('one revision', () => {
    it('reads its mods in the listed order, with the optional ones marked and sizes in bytes', async () => {
        const fetch = fakeFetch({ [GRAPHQL]: answering({ data: { collectionRevision: revision() } }) });
        const found = await new NexusCollections(fetch.impl, headers('KEY')).revision('palworld', 'abc123', 3);
        expect(bodyOf(fetch.requests[0]!).variables).toEqual({ slug: 'abc123', revision: 3, viewAdultContent: true });
        expect(found.revision).toBe(3);
        expect(found.latestRevision).toBe(5);
        expect(found.collection).toMatchObject({ slug: 'abc123', name: 'Cozy Pack', summary: 'Everything cozy.', author: 'Curator', revision: 3, modCount: 4, sizeBytes: 9_000_000, adult: false, url: 'https://www.nexusmods.com/games/palworld/collections/abc123/revisions/3' });
        expect(found.mods).toEqual([
            { modId: 1, fileId: 11, name: 'Mod 1', version: '1.2', sizeBytes: 2048 * 1024, optional: false, adult: false },
            { modId: 2, fileId: 21, name: 'Mod 2', version: '1.2', sizeBytes: 2048 * 1024, optional: true, adult: false },
        ]);
        expect(found).toMatchObject({ external: [], deletedFiles: 0, otherGames: [] });
    });

    it('asks for the newest published revision when none is named, and never for adult content without a key', async () => {
        const fetch = fakeFetch({ [GRAPHQL]: answering({ data: { collectionRevision: revision() } }) });
        await new NexusCollections(fetch.impl, headers()).revision('palworld', 'abc123', null);
        expect(bodyOf(fetch.requests[0]!).variables).toEqual({ slug: 'abc123', viewAdultContent: false });
        expect(fetch.requests[0]?.headers).not.toHaveProperty('apikey');
    });

    it('names what it cannot bring in: things hosted elsewhere, deleted files and another game’s mods', async () => {
        const raw = revision({
            externalResources: [
                { id: 1, name: 'RE-UE4SS', resourceType: 'url', resourceUrl: 'https://github.com/UE4SS-RE/RE-UE4SS', optional: false },
                { id: 2, name: 'Sketchy', resourceType: 'url', resourceUrl: 'javascript:alert(1)', optional: true },
                { id: 3, name: null, resourceUrl: null },
            ],
            modFiles: [modFile(1, 11), { fileId: 99, optional: false, file: null }, modFile(1, 11), modFile(7, 71, { file: { fileId: 71, modId: 7, name: 'Shared', version: '1', size: 1, mod: { modId: 7, name: 'Shared Lib', game: { domainName: 'site' } } } })],
        });
        const found = await new NexusCollections(fakeFetch({ [GRAPHQL]: answering({ data: { collectionRevision: raw } }) }).impl, headers()).revision('palworld', 'abc123', null);
        expect(found.mods.map((m) => m.modId)).toEqual([1]);
        expect(found.external).toEqual([
            { name: 'RE-UE4SS', url: 'https://github.com/UE4SS-RE/RE-UE4SS', optional: false },
            { name: 'Sketchy', url: null, optional: true },
        ]);
        expect(found.deletedFiles).toBe(1);
        expect(found.otherGames).toEqual(['Shared Lib']);
    });

    it('is not found when Nexus has nothing to show, and refused when it is for another game', async () => {
        const of = (body: unknown, key?: string) => new NexusCollections(fakeFetch({ [GRAPHQL]: answering(body) }).impl, headers(key));
        await expect(of({ data: { collectionRevision: null }, errors: [{ message: 'not found' }] }).revision('palworld', 'gone', 1)).rejects.toMatchObject({ code: 'NOT_FOUND', message: expect.stringContaining('needs your Nexus Mods account') });
        await expect(of({ data: { collectionRevision: null } }, 'KEY').revision('palworld', 'gone', 1)).rejects.toMatchObject({ code: 'NOT_FOUND', message: expect.stringContaining('hides adult content') });
        await expect(of({ data: { collectionRevision: revision() } }).revision('skyrim', 'abc123', 3)).rejects.toMatchObject({ code: 'INVALID_ARGS', message: expect.stringContaining('palworld') });
        await expect(of({ data: { collectionRevision: { revisionNumber: 'three' } } }).revision('palworld', 'abc123', 3)).rejects.toMatchObject({ code: 'NEXUS_ERROR', message: expect.stringContaining('may have changed') });
    });

    it('is remembered, per revision', async () => {
        const fetch = fakeFetch({ [GRAPHQL]: answering({ data: { collectionRevision: revision() } }) });
        const collections = new NexusCollections(fetch.impl, headers());
        await collections.revision('palworld', 'abc123', 3);
        await collections.revision('palworld', 'abc123', 3);
        expect(fetch.count(GRAPHQL)).toBe(1);
        await collections.revision('palworld', 'abc123', null);
        expect(fetch.count(GRAPHQL)).toBe(2);
    });

    it('links to the collection’s page', () => {
        expect(collectionPageUrl('palworld', 'abc123')).toBe('https://www.nexusmods.com/games/palworld/collections/abc123');
        expect(collectionPageUrl('palworld', 'abc123', 4)).toBe('https://www.nexusmods.com/games/palworld/collections/abc123/revisions/4');
    });
});

describe('through the service', () => {
    let dir: string;
    const game = { id: 'palworld.steam.game', nexusSlug: 'palworld', modloaders: [] as ManagedGame['modloaders'] } as ManagedGame;
    const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
    beforeEach(async () => {
        dir = await mkdtemp(join(tmpdir(), 'uemh-nexus-collections-'));
    });
    afterEach(async () => {
        await rm(dir, { recursive: true, force: true });
    });
    const setup = (routes: Record<string, Route> = {}, key: string | null = null) => {
        const fetch = fakeFetch(routes);
        const core = fakeCore(dir, { games: [game], key });
        const nexus = createNexusServiceImpl(core.deps, { appVersion: '1.0.0', fetch: fetch.impl, now: () => 1_735_000_000_000, cacheWriteDelayMs: 0 });
        const received = () => core.emitted.filter((e) => e.event === 'nxm.received').map((e) => e.payload as NxmRequest);
        return { nexus, fetch, received };
    };

    it('announces a collection link with its game, without a key and without asking Nexus anything', async () => {
        const { nexus, fetch, received } = setup();
        nexus.receiveNxmUrl('nxm://palworld/collections/abc123/revisions/7');
        await tick();
        expect(received()).toEqual([expect.objectContaining({ gameSlug: 'palworld', gameId: 'palworld.steam.game', modId: 0, fileId: 0, modloaderKind: null, collection: { slug: 'abc123', revision: 7 } })]);
        expect(fetch.requests).toEqual([]);
        const [request] = received();
        // It has no download key to give, and stays until it is dismissed.
        expect(nexus.nxmGrant(request!.token)).toBeNull();
        expect(nexus.pendingNxm()).toEqual([request]);
        // The same link again keeps its one prompt.
        nexus.receiveNxmUrl('nxm://palworld/collections/abc123/revisions/7');
        await tick();
        expect(received().map((r) => r.token)).toEqual([request!.token, request!.token]);
        nexus.dismissNxm(request!.token);
        expect(nexus.pendingNxm()).toEqual([]);
    });

    it('takes "latest", a game nobody manages, and refuses malformed collection links', async () => {
        const { nexus, received } = setup();
        nexus.receiveNxmUrl('nxm://skyrimspecialedition/collections/xyz9/revisions/latest');
        nexus.receiveNxmUrl('nxm://palworld/collections/12345/revisions/1');
        nexus.receiveNxmUrl('nxm://palworld/collections/abc123');
        nexus.receiveNxmUrl('nxm://palworld/collections/abc123/revisions/0');
        nexus.receiveNxmUrl('nxm://palworld/collections/ab-c/revisions/1');
        await tick();
        expect(received()).toEqual([expect.objectContaining({ gameSlug: 'skyrimspecialedition', gameId: null, collection: { slug: 'xyz9', revision: null } })]);
    });

    it('looks a revision up and browses for the handlers, checking what it is given', async () => {
        const { nexus, fetch } = setup({ [GRAPHQL]: (request) => (bodyOf(request).query.includes('collectionsV2') ? json({ data: { collectionsV2: { totalCount: 1, nodes: [node('a1')] } } }) : json({ data: { collectionRevision: revision() } })) }, 'KEY-1234567');
        expect((await nexus.collectionRevision('palworld', 'abc123', null)).collection.name).toBe('Cozy Pack');
        expect((await nexus.browseCollections('palworld', { sort: 'endorsements' })).collections).toHaveLength(1);
        expect(fetch.requests.every((r) => r.url === 'https://api.nexusmods.com/v2/graphql' && r.headers.apikey === 'KEY-1234567')).toBe(true);
        await expect(nexus.collectionRevision('palworld', '../x', null)).rejects.toMatchObject({ code: 'INVALID_ARGS' });
        await expect(nexus.collectionRevision('palworld', '12345', null)).rejects.toMatchObject({ code: 'INVALID_ARGS' });
        await expect(nexus.collectionRevision('Pal World', 'abc123', null)).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    });

    it('hands a mod file’s link to whoever claims it, and announces it when nobody does', async () => {
        const { nexus, received } = setup();
        const seen: NxmRequest[] = [];
        let take = true;
        nexus.claimNxmWith((request) => {
            seen.push(request);
            return take;
        });
        nexus.receiveNxmUrl('nxm://palworld/mods/5/files/50?key=K&expires=1735003600');
        await tick();
        expect(seen).toEqual([expect.objectContaining({ modId: 5, fileId: 50, gameId: 'palworld.steam.game' })]);
        expect(received()).toEqual([]);
        take = false;
        nexus.receiveNxmUrl('nxm://palworld/mods/6/files/60?key=K2&expires=1735003600');
        await tick();
        expect(received()).toEqual([expect.objectContaining({ modId: 6, fileId: 60 })]);
        // A collection's link is never offered to the claimer.
        nexus.receiveNxmUrl('nxm://palworld/collections/abc123/revisions/1');
        await tick();
        expect(seen).toHaveLength(2);
    });
});
