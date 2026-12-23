import { describe, expect, it } from 'vitest';
import { MAX_CONTENT_ENTRIES, contentsUrlOrNull, fetchFileContents, firstFileContents, legacyPreviewUrl, manifestUrl, parseContents, parsePreviewSize, previewEntries } from './contents';

const URL_OK = 'https://file-metadata.nexusmods.com/file/nexus-files-s3-meta/6063/1204/DekXMOG.zip.json';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('parsePreviewSize', () => {
    it('reads the units Nexus writes', () => {
        expect(parsePreviewSize('100 bytes')).toBe(100);
        expect(parsePreviewSize('1.5 kB')).toBe(1536);
        expect(parsePreviewSize('2 MB')).toBe(2 * 1024 ** 2);
        expect(parsePreviewSize('1,024 B')).toBe(1024);
        expect(parsePreviewSize(42)).toBe(42);
    });
    it('gives 0 for anything else', () => {
        expect(parsePreviewSize('big')).toBe(0);
        expect(parsePreviewSize('3 parsecs')).toBe(0);
        expect(parsePreviewSize(null)).toBe(0);
        expect(parsePreviewSize(-5)).toBe(0);
    });
});

describe('previewEntries', () => {
    it('flattens the tree in order, folders ending with a slash', () => {
        const tree = {
            children: [
                {
                    path: 'Pal',
                    name: 'Pal',
                    type: 'directory',
                    children: [{ path: 'Pal/Content/x.pak', name: 'x.pak', type: 'file', size: '1 kB' }],
                },
                { path: 'README.txt', name: 'README.txt', type: 'file', size: '10 bytes' },
            ],
        };
        expect(previewEntries(tree)).toEqual({
            entries: [
                { path: 'Pal/', isDirectory: true, sizeBytes: 0 },
                { path: 'Pal/Content/x.pak', isDirectory: false, sizeBytes: 1024 },
                { path: 'README.txt', isDirectory: false, sizeBytes: 10 },
            ],
            truncated: false,
        });
    });

    it('builds paths from names when a node has none, and drops traversal and junk', () => {
        const tree = {
            children: [
                { name: 'Mods', type: 'directory', children: [{ name: 'a.lua', type: 'file' }, 'junk', null] },
                { path: '../evil.dll', name: 'evil.dll', type: 'file' },
                { path: '\\Win64\\x.dll', type: 'file' },
            ],
        };
        expect(previewEntries(tree).entries.map((e) => e.path)).toEqual(['Mods/', 'Mods/a.lua', 'Win64/x.dll']);
    });

    it('stops at the entry cap and says so', () => {
        const children = Array.from({ length: MAX_CONTENT_ENTRIES + 5 }, (_, i) => ({ path: `f${i}`, type: 'file' }));
        const result = previewEntries({ children });
        expect(result.entries).toHaveLength(MAX_CONTENT_ENTRIES);
        expect(result.truncated).toBe(true);
    });

    it('survives input that is not a tree', () => {
        expect(previewEntries('nope')).toEqual({ entries: [], truncated: false });
        expect(previewEntries(null)).toEqual({ entries: [], truncated: false });
    });
});

describe('contentsUrlOrNull', () => {
    it('only accepts https on nexusmods.com', () => {
        expect(contentsUrlOrNull(URL_OK)).toBe(URL_OK);
        expect(contentsUrlOrNull('http://file-metadata.nexusmods.com/x.json')).toBeNull();
        expect(contentsUrlOrNull('https://nexusmods.com.evil.example/x.json')).toBeNull();
        expect(contentsUrlOrNull('https://user:pw@file-metadata.nexusmods.com/x.json')).toBeNull();
        expect(contentsUrlOrNull('')).toBeNull();
    });
});

describe('fetchFileContents', () => {
    it('fetches and flattens the preview', async () => {
        const seen: string[] = [];
        const result = await fetchFileContents(async (url) => {
            seen.push(url);
            return json({ children: [{ path: 'a.pak', type: 'file', size: '1 kB' }] });
        }, URL_OK);
        expect(seen).toEqual([URL_OK]);
        expect(result?.entries).toEqual([{ path: 'a.pak', isDirectory: false, sizeBytes: 1024 }]);
    });

    it('gives null when Nexus has no preview', async () => {
        expect(await fetchFileContents(async () => new Response('missing', { status: 404 }), URL_OK)).toBeNull();
        expect(await fetchFileContents(async () => new Response('<!doctype html>', { status: 200 }), URL_OK)).toBeNull();
    });

    it('never fetches a link off Nexus', async () => {
        let called = false;
        const result = await fetchFileContents(async () => {
            called = true;
            return json({});
        }, 'https://example.com/x.json');
        expect(result).toBeNull();
        expect(called).toBe(false);
    });

    it('refuses a redirect off https', async () => {
        const fetchImpl = async () => new Response(null, { status: 302, headers: { location: 'http://file-metadata.nexusmods.com/x.json' } });
        await expect(fetchFileContents(fetchImpl, URL_OK)).rejects.toMatchObject({ code: 'NETWORK' });
    });

    it('reports other failures as a Nexus error', async () => {
        await expect(fetchFileContents(async () => new Response('', { status: 500 }), URL_OK)).rejects.toMatchObject({ code: 'NEXUS_ERROR' });
    });
});

describe('parseContents', () => {
    it('reads the newer manifest format (flat file list, sizes in bytes)', () => {
        const manifest = {
            version: 1,
            archive: { size: 100, hashes: {} },
            files: [
                { file_path: 'dwmapi.dll', file_size: 61952, file_hashes: { MD5: 'x' } },
                { file_path: 'ue4ss\\Mods\\x\\main.lua', file_size: 2950 },
                { file_path: '../escape.dll', file_size: 1 },
                { file_size: 5 },
                'junk',
            ],
        };
        expect(parseContents(manifest)).toEqual({
            entries: [
                { path: 'dwmapi.dll', isDirectory: false, sizeBytes: 61952 },
                { path: 'ue4ss/Mods/x/main.lua', isDirectory: false, sizeBytes: 2950 },
            ],
            truncated: false,
        });
    });

    it('reads the older preview tree, where folders are the nodes with children', () => {
        const tree = { name: '', children: [{ name: 'Pal', children: [{ name: 'Content', children: [{ name: 'x.pak', size: '1.5 kB' }] }] }, { name: 'readme.txt', size: '10 bytes' }] };
        expect(parseContents(tree).entries).toEqual([
            { path: 'Pal/', isDirectory: true, sizeBytes: 0 },
            { path: 'Pal/Content/', isDirectory: true, sizeBytes: 0 },
            { path: 'Pal/Content/x.pak', isDirectory: false, sizeBytes: 1536 },
            { path: 'readme.txt', isDirectory: false, sizeBytes: 10 },
        ]);
    });
});

describe('manifestUrl / legacyPreviewUrl', () => {
    const KEY = '72/4f/3e/724f3e98-fdea-4df3-b026-ae50b112f9ae';
    it('sends newer uploads to the manifest host', () => {
        expect(manifestUrl(KEY)).toBe(`https://mod-file-manifests.nexusmods.com/${KEY}`);
        expect(manifestUrl('Mod-16-0-2-1707255484.zip')).toBeNull();
        expect(manifestUrl('72/4f/3e/../../x')).toBeNull();
        expect(manifestUrl(null)).toBeNull();
    });
    it('sends older uploads to the preview tree, encoded', () => {
        expect(legacyPreviewUrl(6063, 16, 'Map Unlocker v0.2.zip')).toBe('https://file-metadata.nexusmods.com/file/production-nexus-files-s3-meta/6063/16/Map%20Unlocker%20v0.2.zip.json');
        expect(legacyPreviewUrl(6063, 16, KEY)).toBeNull();
        expect(legacyPreviewUrl(6063, 16, '../x.zip')).toBeNull();
        expect(legacyPreviewUrl(6063, 16, 'a/b.zip')).toBeNull();
    });
});

describe('firstFileContents', () => {
    const A = 'https://mod-file-manifests.nexusmods.com/a';
    const B = 'https://file-metadata.nexusmods.com/b.json';
    it('uses the first link that has a list', async () => {
        const seen: string[] = [];
        const result = await firstFileContents(async (url) => {
            seen.push(url);
            return url === A ? new Response('', { status: 404 }) : json({ files: [{ file_path: 'x', file_size: 1 }] });
        }, [A, null, B, B]);
        expect(seen).toEqual([A, B]);
        expect(result?.entries).toHaveLength(1);
    });
    it('gives null when no link has one, and only fails when every link failed', async () => {
        expect(await firstFileContents(async () => new Response('', { status: 404 }), [A, B])).toBeNull();
        expect(await firstFileContents(async () => json({}), [])).toBeNull();
        await expect(firstFileContents(async () => new Response('', { status: 500 }), [A])).rejects.toMatchObject({ code: 'NEXUS_ERROR' });
        expect(await firstFileContents(async (url) => (url === A ? new Response('', { status: 500 }) : json({ files: [{ file_path: 'y' }] })), [A, B])).toMatchObject({ entries: [{ path: 'y' }] });
    });
});
