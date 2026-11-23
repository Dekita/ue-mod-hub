import { describe, expect, it } from 'vitest';
import { NxmStore, parseNxmUrl } from './nxm';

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

    it('hands out the key once per token', () => {
        const store = new NxmStore(() => NOW);
        const request = store.add(parsed, 'palworld.steam.game');
        expect(request).not.toHaveProperty('key');
        expect(store.pending()).toHaveLength(1);
        expect(store.take(request.token)).toEqual(parsed);
        expect(store.take(request.token)).toBeNull();
        expect(store.pending()).toHaveLength(0);
    });

    it('drops entries once expired', () => {
        let now = NOW;
        const store = new NxmStore(() => now);
        const request = store.add(parsed, null);
        now = FUTURE * 1000 + 1;
        expect(store.pending()).toHaveLength(0);
        expect(store.take(request.token)).toBeNull();
    });

    it('dismiss removes, and a newer link for the same file replaces the old one', () => {
        const store = new NxmStore(() => NOW);
        const first = store.add(parsed, null);
        const second = store.add({ ...parsed, key: 'k2' }, null);
        expect(store.pending().map((r) => r.token)).toEqual([second.token]);
        expect(store.take(first.token)).toBeNull();
        store.dismiss(second.token);
        expect(store.pending()).toEqual([]);
    });
});
