/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/nexus/nxm.test.ts
* 
* Tests for parsing nxm:// links and validating their game slug and expiry.
* 
*/
import { describe, expect, it } from 'vitest';
import { NxmStore, parseNxmCollectionUrl, parseNxmLink, parseNxmUrl } from './nxm';

const NOW = 1_735_000_000_000;
const FUTURE = Math.floor(NOW / 1000) + 3600;
const link = (rest: string) => `nxm://palworld/mods/2017/files/8213?key=KWVYopKUGVMi42jyp9mt_Q&expires=${FUTURE}${rest}`;

describe('parseNxmUrl', () => {
    it('parses a valid link and ignores unknown params', () => {
        const result = parseNxmUrl(link('&user_id=51283421&foo=bar'), NOW);
        expect(result).toEqual({
            ok: true,
            value: { gameSlug: 'palworld', modId: 2017, fileId: 8213, key: 'KWVYopKUGVMi42jyp9mt_Q', expires: FUTURE },
        });
    });

    it('never lets query params override the ids from the path', () => {
        const result = parseNxmUrl(link('&mod_id=1&file_id=2&game_slug=skyrim'), NOW);
        expect(result.ok && result.value).toMatchObject({ gameSlug: 'palworld', modId: 2017, fileId: 8213 });
    });

    it.each([
        ['wrong scheme', `https://palworld/mods/1/files/2?key=a&expires=${FUTURE}`],
        ['zero id', `nxm://palworld/mods/0/files/2?key=a&expires=${FUTURE}`],
        ['non-numeric id', `nxm://palworld/mods/abc/files/2?key=a&expires=${FUTURE}`],
        ['negative id', `nxm://palworld/mods/-1/files/2?key=a&expires=${FUTURE}`],
        ['huge id', `nxm://palworld/mods/99999999999/files/2?key=a&expires=${FUTURE}`],
        ['extra path', `nxm://palworld/mods/1/files/2/extra?key=a&expires=${FUTURE}`],
        ['collection link', `nxm://palworld/collections/abc/revisions/1`],
        ['bad slug', `nxm://pal%20world/mods/1/files/2?key=a&expires=${FUTURE}`],
        ['missing key', `nxm://palworld/mods/1/files/2?expires=${FUTURE}`],
        ['missing expires', `nxm://palworld/mods/1/files/2?key=a`],
        ['repeated key', `nxm://palworld/mods/1/files/2?key=a&key=b&expires=${FUTURE}`],
        ['bad key chars', `nxm://palworld/mods/1/files/2?key=%3Cscript%3E&expires=${FUTURE}`],
        ['credentials', `nxm://user:pw@palworld/mods/1/files/2?key=a&expires=${FUTURE}`],
        ['expired', `nxm://palworld/mods/1/files/2?key=a&expires=${Math.floor(NOW / 1000) - 1}`],
        ['garbage', 'not a url'],
    ])('rejects %s', (_name, url) => {
        expect(parseNxmUrl(url, NOW).ok).toBe(false);
    });
});

describe('NxmStore', () => {
    const parsed = { gameSlug: 'palworld', modId: 1, fileId: 2, key: 'k', expires: FUTURE };
    /** Adds a link that is expected to be announced. */
    const add = (store: NxmStore, link: typeof parsed, gameId: string | null) => {
        const request = store.add(link, gameId);
        if (!request) throw new Error('the link was not stored');
        return request;
    };

    it('gives the key without using the link up', () => {
        const store = new NxmStore(() => NOW);
        const request = add(store, parsed, 'palworld.steam.game');
        expect(request).not.toHaveProperty('key');
        expect(store.grant(request.token)).toEqual(parsed);
        expect(store.grant(request.token)).toEqual(parsed);
        expect(store.pending()).toHaveLength(1);
    });

    it('does not list a link while it downloads, and lists it again when the download failed', () => {
        const store = new NxmStore(() => NOW);
        const request = add(store, parsed, null);
        store.start(request.token);
        expect(store.pending()).toEqual([]);
        // Still known: the download may ask for the key again.
        expect(store.grant(request.token)).toEqual(parsed);
        expect(store.fail(request.token)).toEqual(request);
        expect(store.pending()).toEqual([request]);
    });

    it('drops entries once expired, also one that was downloading', () => {
        let now = NOW;
        const store = new NxmStore(() => now);
        const request = add(store, parsed, null);
        const downloading = add(store, { ...parsed, fileId: 3 }, null);
        store.start(downloading.token);
        now = FUTURE * 1000 + 1;
        expect(store.pending()).toHaveLength(0);
        expect(store.grant(request.token)).toBeNull();
        expect(store.fail(downloading.token)).toBeNull();
        expect(store.pending()).toHaveLength(0);
    });

    it('dismiss removes, and a newer link for the same file takes the place of the old one under its token', () => {
        const store = new NxmStore(() => NOW);
        const first = add(store, parsed, null);
        const second = add(store, { ...parsed, key: 'k2' }, 'palworld.steam.game');
        // one prompt, still answered by the token the renderer already holds, now with the newer key
        expect(second.token).toBe(first.token);
        expect(second.gameId).toBe('palworld.steam.game');
        expect(store.pending().map((r) => r.token)).toEqual([first.token]);
        expect(store.grant(first.token)).toEqual({ ...parsed, key: 'k2' });
        store.dismiss(first.token);
        expect(store.pending()).toEqual([]);
        expect(store.fail(first.token)).toBeNull();
    });

    it('ignores a link for a file that is being downloaded, keeping its newer key for a retry', () => {
        const store = new NxmStore(() => NOW);
        const first = add(store, parsed, null);
        store.start(first.token);
        expect(store.add({ ...parsed, key: 'k2', expires: FUTURE + 60 }, null)).toBeNull();
        // nothing new to ask about, and no second download of the file
        expect(store.pending()).toEqual([]);
        // Nexus refusing the first key does not take the link with it: it holds the newer one now
        store.refuse('k');
        expect(store.fail(first.token)).toEqual(first);
        expect(store.grant(first.token)).toEqual({ ...parsed, key: 'k2', expires: FUTURE + 60 });
    });

    it('makes room by dropping the oldest link that is not being downloaded', () => {
        const store = new NxmStore(() => NOW);
        const downloading = add(store, { ...parsed, fileId: 100 }, null);
        store.start(downloading.token);
        const oldest = add(store, { ...parsed, fileId: 101 }, null);
        for (let fileId = 102; fileId < 126; fileId++) add(store, { ...parsed, fileId }, null);
        expect(store.grant(downloading.token)).not.toBeNull();
        expect(store.grant(oldest.token)).toBeNull();
    });

    it('forgets every link with a key Nexus refused', () => {
        const store = new NxmStore(() => NOW);
        const refused = add(store, parsed, null);
        const other = add(store, { ...parsed, fileId: 3, key: 'k2' }, null);
        store.start(refused.token);
        store.refuse('k');
        expect(store.fail(refused.token)).toBeNull();
        expect(store.pending().map((r) => r.token)).toEqual([other.token]);
    });
});

describe('collection links', () => {
    it('reads the game, the slug and the revision; "latest" is the newest published', () => {
        expect(parseNxmCollectionUrl('nxm://palworld/collections/Abc123/revisions/7')).toEqual({ ok: true, value: { gameSlug: 'palworld', slug: 'Abc123', revision: 7 } });
        expect(parseNxmCollectionUrl(' nxm://PalWorld/collections/abc_1/revisions/latest/ ')).toEqual({ ok: true, value: { gameSlug: 'palworld', slug: 'abc_1', revision: null } });
        // No key is needed, and query parameters do not count.
        expect(parseNxmCollectionUrl('nxm://palworld/collections/abc123/revisions/2?key=x&expires=1&slug=other')).toEqual({ ok: true, value: { gameSlug: 'palworld', slug: 'abc123', revision: 2 } });
    });

    it.each([
        ['the older form with a numeric id', 'nxm://palworld/collections/12345/revisions/1'],
        ['no revision', 'nxm://palworld/collections/abc123'],
        ['revision zero', 'nxm://palworld/collections/abc123/revisions/0'],
        ['a revision that is not a number', 'nxm://palworld/collections/abc123/revisions/newest'],
        ['a slug with other characters', 'nxm://palworld/collections/ab-c/revisions/1'],
        ['a path beyond the revision', 'nxm://palworld/collections/abc123/revisions/1/extra'],
        ['an over-long slug', `nxm://palworld/collections/${'a'.repeat(41)}/revisions/1`],
        ['another scheme', 'https://palworld/collections/abc123/revisions/1'],
        ['credentials', 'nxm://user:pw@palworld/collections/abc123/revisions/1'],
        ['a bad game', 'nxm://pal%20world/collections/abc123/revisions/1'],
    ])('refuses %s', (_name, url) => {
        expect(parseNxmCollectionUrl(url).ok).toBe(false);
        expect(parseNxmLink(url, NOW).ok).toBe(false);
    });

    it('tells a mod file’s link from a collection’s, and keeps the reason a broken file link was refused', () => {
        expect(parseNxmLink(`nxm://palworld/mods/1/files/2?key=k&expires=${FUTURE}`, NOW)).toMatchObject({ ok: true, kind: 'file', value: { modId: 1, fileId: 2 } });
        expect(parseNxmLink('nxm://palworld/collections/abc123/revisions/3', NOW)).toEqual({ ok: true, kind: 'collection', value: { gameSlug: 'palworld', slug: 'abc123', revision: 3 } });
        expect(parseNxmLink('nxm://palworld/mods/1/files/2', NOW)).toEqual({ ok: false, reason: 'key/expires missing or repeated' });
        expect(parseNxmLink('nxm://palworld/something/else', NOW)).toEqual({ ok: false, reason: 'not a mod file link' });
    });

    it('are stored without a key, once per collection and revision, beside file links', () => {
        const store = new NxmStore(() => NOW);
        const first = store.addCollection({ gameSlug: 'palworld', slug: 'abc123', revision: 3 }, 'palworld.steam.game');
        expect(first).toMatchObject({ gameSlug: 'palworld', gameId: 'palworld.steam.game', modId: 0, fileId: 0, modloaderKind: null, collection: { slug: 'abc123', revision: 3 } });
        expect(store.addCollection({ gameSlug: 'palworld', slug: 'abc123', revision: 3 }, null).token).toBe(first.token);
        expect(store.addCollection({ gameSlug: 'palworld', slug: 'abc123', revision: null }, null).token).not.toBe(first.token);
        expect(store.pending()).toHaveLength(2);
        // Nothing to download with, and a refused empty key takes nothing away.
        expect(store.grant(first.token)).toBeNull();
        store.refuse('');
        expect(store.pending()).toHaveLength(2);
        // A file link never takes a collection's place.
        const file = store.add({ gameSlug: 'palworld', modId: 9, fileId: 90, key: 'k', expires: FUTURE }, null);
        expect(file?.token).not.toBe(first.token);
        store.dismiss(first.token);
        expect(store.pending().map((r) => r.token)).not.toContain(first.token);
    });

    it('wait a day for the user, then are dropped', () => {
        let now = NOW;
        const store = new NxmStore(() => now);
        store.addCollection({ gameSlug: 'palworld', slug: 'abc123', revision: 3 }, null);
        now += 23 * 3_600_000;
        expect(store.pending()).toHaveLength(1);
        now += 2 * 3_600_000;
        expect(store.pending()).toEqual([]);
    });
});
