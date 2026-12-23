/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/units.test.ts
* 
* Tests for the mods module units: manifest, marker scan, archive cache, keys, collection parsing,
* updates and mutex.
* 
*/
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '@shared/errors';
import type { NexusFile } from '@shared/types';
import { nullLogger } from '../base/logger';
import { ArchiveCache, safeFileName } from './store/cache';
import { MOD_KEY_PATTERN } from '@shared/contract';
import { localKey, localSlug, nameFromFileName } from './store/keys';
import { MANIFEST_FILE } from '../game-files/app-files';
import { emptyManifest, importLegacyConfig, readManifest, writeManifest } from './store/manifest';
import type { Manifest } from './store/manifest';
import { fileContains, hasLogicModMarker } from './plan/marker';
import { buildCollectionFile, collectionFileName, parseCollection } from './lists/collection';
import { PlanStore } from './lists/modlist';
import { KeyedMutex } from '../base/mutex';
import type { InstallLayout } from './plan/layout';
import { compareVersions, findUpdate, newestMainFile } from './updates';

let dir: string;
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'uemh-units-'));
});
afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
});

const layout: InstallLayout = {
    projectRoot: 'Pal',
    platformBinaries: 'Pal/Binaries/Win64',
    dnaRoot: 'Pal/DNA',
    dnaSupported: false,
    dirs: {
        gameRoot: '',
        projectRoot: 'Pal',
        binaries: 'Pal/Binaries',
        content: 'Pal/Content',
        paks: 'Pal/Content/Paks',
        pakMods: 'Pal/Content/Paks/~mods',
        logicMods: 'Pal/Content/Paks/LogicMods',
        ue4ssMods: 'Pal/Binaries/Win64/Mods',
        dnaMods: 'Pal/DNA/Mods',
        dnaPatches: 'Pal/DNA/Patches',
        movies: 'Pal/Content/Movies',
        splash: 'Pal/Content/Splash',
    },
};

describe('manifest', () => {
    const sample = (): Manifest => ({
        ...emptyManifest(),
        mods: [
            {
                key: 'nexus:1',
                source: 'nexus',
                name: 'One',
                version: '1.0',
                enabled: true,
                target: 'pakMods',
                requestedTarget: 'auto',
                nexus: { modId: 1, fileId: 2 },
                archive: { ref: 'archives/palworld/1-2-one.zip', fileName: 'one.zip' },
                installedAt: '2024-01-01T00:00:00.000Z',
                gameBuild: '123',
                pictureUrl: null,
                summary: null,
                files: [{ path: 'Pal/Content/Paks/~mods/one.pak', size: 3, sha1: 'a'.repeat(40) }],
                backups: [{ path: 'Pal/Content/Movies/x.bk2', backupPath: 'uemodhub-backups/nexus-1/Pal/Content/Movies/x.bk2' }],
            },
        ],
    });

    it('round-trips atomically', async () => {
        await writeManifest(dir, sample());
        expect(await readManifest(dir, layout, nullLogger)).toEqual(sample());
        expect(JSON.parse(readFileSync(join(dir, MANIFEST_FILE), 'utf8'))).toMatchObject({ format: 'uemodhub.manifest', version: 1 });
    });

    it('refuses to write unsafe paths', async () => {
        const bad = sample();
        bad.mods[0]!.files[0]!.path = '../outside.pak';
        await expect(writeManifest(dir, bad)).rejects.toThrow();
    });

    const copiesOf = (): string[] => readdirSync(dir).filter((name) => name.startsWith(`${MANIFEST_FILE}.corrupt-`));

    it('keeps the valid records of a damaged manifest, reports the rest, and never changes the file when reading', async () => {
        const good = sample().mods[0]!;
        const damaged = JSON.stringify({
            format: 'uemodhub.manifest',
            version: 1,
            mods: [good, { ...good, key: 'nexus:2', name: 'Two', files: [{ path: '../outside.pak', size: 1, sha1: null }] }, 'junk', { ...good, name: 'Same key again' }],
        });
        writeFileSync(join(dir, MANIFEST_FILE), damaged);
        const reports: string[] = [];
        const read = await readManifest(dir, layout, nullLogger, undefined, (problem) => reports.push(problem));
        expect(read.mods).toEqual([good]);
        expect(reports).toHaveLength(1);
        expect(reports[0]).toContain('3 mod(s) in it could not be read');
        expect(reports[0]).toContain('Two');
        // a read (listing mods needs no lock) leaves the file exactly as it was
        expect(readFileSync(join(dir, MANIFEST_FILE), 'utf8')).toBe(damaged);
        expect(copiesOf()).toEqual([]);

        // the first change keeps a copy of what could not be read; later ones have nothing to keep
        await writeManifest(dir, read);
        expect(copiesOf()).toHaveLength(1);
        expect(readFileSync(join(dir, copiesOf()[0]!), 'utf8')).toBe(damaged);
        await writeManifest(dir, read);
        expect(copiesOf()).toHaveLength(1);
        expect(await readManifest(dir, layout, nullLogger)).toEqual({ ...emptyManifest(), mods: [good] });
    });

    it('reads nothing from a manifest that is not JSON or not a manifest, and still keeps it at the next change', async () => {
        for (const content of ['{not json', '{"format":"nope"}', '[1,2]']) {
            for (const name of readdirSync(dir)) rmSync(join(dir, name), { recursive: true, force: true });
            writeFileSync(join(dir, MANIFEST_FILE), content);
            const reports: string[] = [];
            expect(await readManifest(dir, layout, nullLogger, undefined, (problem) => reports.push(problem))).toEqual(emptyManifest());
            expect(reports[0]).toContain('Nothing in it could be read');
            expect(existsSync(join(dir, MANIFEST_FILE))).toBe(true);
            await writeManifest(dir, emptyManifest());
            expect(copiesOf()).toHaveLength(1);
            expect(readFileSync(join(dir, copiesOf()[0]!), 'utf8')).toBe(content);
        }
    });

    it('refuses a manifest written by a newer version instead of reading it as empty', async () => {
        const newer = JSON.stringify({ format: 'uemodhub.manifest', version: 2, mods: [{ ...sample().mods[0], somethingNew: true }] });
        writeFileSync(join(dir, MANIFEST_FILE), newer);
        await expect(readManifest(dir, layout, nullLogger)).rejects.toMatchObject({ code: 'UNSUPPORTED', message: expect.stringContaining('newer version') });
        expect(readFileSync(join(dir, MANIFEST_FILE), 'utf8')).toBe(newer);
    });

    it('imports the legacy config (mods and local_mods, ignoring ue4ss)', () => {
        const root = join('X:', 'Games', 'Palworld');
        const now = new Date('2024-02-02T00:00:00.000Z');
        const manifest = importLegacyConfig(
            {
                mods: {
                    '489': {
                        root: join(root, 'Pal', 'Content', 'Paks', '~mods'),
                        version: '2.3',
                        file_id: 6181,
                        file_name: 'DekPalDetails-489-2-3-1719888927.zip',
                        entries: ['DekPalDetails/', 'DekPalDetails/DekPalDetails_P.pak'],
                    },
                    '577': {
                        root: join(root, 'Pal', 'Binaries', 'Win64'),
                        version: 1.8,
                        file_id: 6185,
                        file_name: 'DekModConfigMenu-577-1-8.zip',
                        entries: ['Mods/', 'Mods/ModConfigMenu/', 'Mods/ModConfigMenu/Scripts/main.lua', '../../escape.txt'],
                    },
                    '600': { version: '1', file_id: 1, file_name: 'Movie.zip', entries: ['Movies/', 'Movies/Intro.bk2'] },
                    bogus: { entries: [] },
                },
                local_mods: {
                    'My Local Mod': {
                        root: join(root, 'Pal', 'Content', 'Paks', 'LogicMods'),
                        version: 'local',
                        file_id: 'local',
                        file_name: 'thing.zip',
                        entries: ['Thing.pak'],
                        local: true,
                        description: 'desc',
                        thumbnail: 'javascript:alert(1)',
                    },
                },
                ue4ss: { version: 'v3' },
            },
            root,
            layout,
            now,
        );
        expect(manifest.mods.map((m) => [m.key, m.name, m.version, m.target, m.files.map((f) => f.path), m.archive?.ref ?? null])).toEqual([
            ['nexus:489', 'DekPalDetails', '2.3', 'pakMods', ['Pal/Content/Paks/~mods/DekPalDetails/DekPalDetails_P.pak'], 'DekPalDetails-489-2-3-1719888927.zip'],
            ['nexus:577', 'DekModConfigMenu', '1.8', 'gameRoot', ['Pal/Binaries/Win64/Mods/ModConfigMenu/Scripts/main.lua'], 'DekModConfigMenu-577-1-8.zip'],
            ['nexus:600', 'Movie', '1', 'content', ['Pal/Content/Movies/Intro.bk2'], 'Movie.zip'],
            ['local:my-local-mod', 'My Local Mod', 'local', 'logicMods', ['Pal/Content/Paks/LogicMods/Thing.pak'], null],
        ]);
        expect(manifest.mods[2]?.backups).toEqual([{ path: 'Pal/Content/Movies/Intro.bk2', backupPath: 'Pal/Content/Movies/Intro.bk2.bak' }]);
        expect(manifest.mods[3]).toMatchObject({ source: 'local', pictureUrl: null, summary: 'desc', nexus: null });
        expect(manifest.mods.every((m) => m.enabled && m.installedAt === now.toISOString())).toBe(true);
    });

    it('imports a legacy config that has only local_mods (no mods object)', () => {
        const root = join('X:', 'Games', 'Palworld');
        const local = { root: join(root, 'Pal', 'Content', 'Paks', '~mods'), version: 'local', file_id: 'local', file_name: 'a.zip', entries: ['a.pak'], local: true };
        expect(importLegacyConfig({ local_mods: { A: local } }, root, layout, new Date(0)).mods.map((m) => m.key)).toEqual(['local:a']);
        expect(importLegacyConfig({ mods: null, local_mods: { A: local } }, root, layout, new Date(0)).mods).toHaveLength(1);
    });

    it('keeps one record per Nexus mod when the legacy config lists it twice', () => {
        const root = join('X:', 'Games', 'Palworld');
        const mod = { root: join(root, 'Pal'), version: '1', file_id: 2, file_name: 'a.zip', entries: ['a.pak'] };
        const manifest = importLegacyConfig({ mods: { '489': mod, '0489': { ...mod, file_id: 3 } } }, root, layout);
        expect(manifest.mods.map((m) => m.key)).toEqual(['nexus:489']);
        expect(manifest.mods.every((m) => MOD_KEY_PATTERN.test(m.key))).toBe(true);
    });

    it('reads the legacy file only when there is no manifest, and renames it on the first save', async () => {
        const legacy = JSON.stringify({ mods: { '1': { root: join(dir, 'Pal'), version: '1', file_id: 2, file_name: 'a.zip', entries: ['a.pak'] } } });
        writeFileSync(join(dir, 'palhub.config.json'), legacy);
        expect((await readManifest(dir, layout, nullLogger)).mods).toHaveLength(1);
        expect(existsSync(join(dir, MANIFEST_FILE))).toBe(false);
        expect(existsSync(join(dir, 'palhub.config.json'))).toBe(true);
        await writeManifest(dir, emptyManifest());
        expect((await readManifest(dir, layout, nullLogger)).mods).toHaveLength(0);
        expect(existsSync(join(dir, 'palhub.config.json'))).toBe(false);
        expect(readFileSync(join(dir, 'palhub.config.json.imported'), 'utf8')).toBe(legacy);
        // A deleted manifest is rebuilt from the renamed copy.
        rmSync(join(dir, MANIFEST_FILE));
        expect((await readManifest(dir, layout, nullLogger)).mods).toHaveLength(1);
    });
});

describe('marker scan', () => {
    it('finds the marker across chunk boundaries without loading the file', async () => {
        const file = join(dir, 'big.pak');
        const padding = Buffer.alloc((1 << 20) - 5, 0x41);
        writeFileSync(file, Buffer.concat([padding, Buffer.from('ModActor.uasset'), Buffer.alloc(100)]));
        expect(await fileContains(file, [Buffer.from('ModActor.uasset')])).toBe(true);
        expect(await hasLogicModMarker([file])).toBe(true);
        const plain = join(dir, 'plain.pak');
        writeFileSync(plain, Buffer.alloc(3000, 0x42));
        expect(await hasLogicModMarker([plain])).toBe(false);
        const txt = join(dir, 'notes.txt');
        writeFileSync(txt, 'ModActor.uasset');
        expect(await hasLogicModMarker([txt])).toBe(false);
    });
});

describe('cache', () => {
    it.each([
        ['Mod-1-2.zip', 'Mod-1-2.zip'],
        ['..\\..\\Windows\\evil.zip', 'evil.zip'],
        ['../../etc/passwd', 'passwd'],
        ['a:b?c*.7z', 'a_b_c_.7z'],
        ['CON.zip', '_CON.zip'],
        ['trailing. ', 'trailing'],
        ['', 'archive.zip'],
        ['..', 'archive.zip'],
    ])('safeFileName(%s) = %s', (input, output) => {
        expect(safeFileName(input)).toBe(output);
    });

    it('caps long names and keeps the extension', () => {
        const name = safeFileName(`${'x'.repeat(300)}.zip`);
        expect(name.length).toBe(120);
        expect(name.endsWith('.zip')).toBe(true);
    });

    it('lists only archives it owns and clears unused ones', async () => {
        const cacheDir = join(dir, 'cache');
        mkdirSync(join(cacheDir, 'archives', 'local'), { recursive: true });
        writeFileSync(join(cacheDir, 'archives', 'local', 'abc-a.zip'), 'a');
        writeFileSync(join(cacheDir, 'archives', 'local', 'abc-b.zip'), 'bb');
        writeFileSync(join(cacheDir, 'old.zip'), 'old');
        writeFileSync(join(cacheDir, 'unrelated.zip'), 'keep me');
        writeFileSync(join(cacheDir, 'palhub.config.json'), JSON.stringify({ palworld: { '5': { '50': { ver: '1', zip: 'old.zip' } } }, ue4ss: { x: 'y' } }));
        const cache = new ArchiveCache({
            cacheDir: () => cacheDir,
            nexus: { getDownloadUrl: async () => 'https://x.invalid' },
            downloads: { toFile: async () => ({ sizeBytes: 0 }) },
            logger: nullLogger,
        });
        const inUse = new Map([['archives/local/abc-a.zip', ['local:a']]]);
        const listed = await cache.list(inUse);
        expect(listed.map((a) => [a.fileName, a.inUseBy, a.modId])).toEqual([
            ['abc-a.zip', ['local:a'], null],
            ['abc-b.zip', [], null],
            ['old.zip', [], 5],
        ]);
        // Once the app saves its own index, the old record is renamed and still read from there.
        await cache.delete('archives/local/abc-b.zip');
        expect(existsSync(join(cacheDir, 'palhub.config.json'))).toBe(false);
        expect(existsSync(join(cacheDir, 'palhub.config.json.imported'))).toBe(true);
        expect((await cache.list(inUse)).find((a) => a.fileName === 'old.zip')?.modId).toBe(5);
        // abc-b.zip (2 bytes) is gone already: only old.zip (3 bytes) is left to clear.
        expect(await cache.deleteUnused(inUse)).toBe(3);
        expect(existsSync(join(cacheDir, 'archives', 'local', 'abc-a.zip'))).toBe(true);
        expect(existsSync(join(cacheDir, 'old.zip'))).toBe(false);
        expect(existsSync(join(cacheDir, 'unrelated.zip'))).toBe(true);
        expect(() => cache.absPath('../outside.zip')).toThrow();
    });
});

describe('shared nexus downloads', () => {
    const request = (signal?: AbortSignal) => ({ gameKey: 'palworld', nexusSlug: 'palworld', modId: 5, fileId: 50, fileName: 'Mod-5-50.zip', signal });

    function slowCache(cacheDir: string) {
        let finish!: () => void;
        let downloadSignal: AbortSignal | undefined;
        let downloads = 0;
        const cache = new ArchiveCache({
            cacheDir: () => cacheDir,
            nexus: { getDownloadUrl: async () => 'https://x.invalid' },
            downloads: {
                toFile: async (_url: string, path: string, options: { signal?: AbortSignal }) => {
                    downloads++;
                    downloadSignal = options.signal;
                    await new Promise<void>((resolve, reject) => {
                        finish = resolve;
                        options.signal?.addEventListener('abort', () => reject(new AppError('CANCELLED', 'Cancelled')));
                    });
                    mkdirSync(dirname(path), { recursive: true });
                    writeFileSync(path, 'zip');
                    return { sizeBytes: 3 };
                },
            },
            logger: nullLogger,
        });
        return { cache, finish: () => finish(), signal: () => downloadSignal, count: () => downloads };
    }
    const tick = () => new Promise((resolve) => setTimeout(resolve, 10));
    /** Both jobs have joined the one download: it started, and the second had time to look in the cache too. */
    const bothJoined = async (count: () => number) => {
        for (let i = 0; i < 200 && count() === 0; i++) await tick();
        for (let i = 0; i < 5; i++) await tick();
    };

    it('keeps downloading for the other job when one of two jobs is cancelled', async () => {
        const { cache, finish, signal, count } = slowCache(join(dir, 'cache'));
        const a = new AbortController();
        const first = cache.ensureNexus(request(a.signal));
        const second = cache.ensureNexus(request(new AbortController().signal));
        await bothJoined(count);
        a.abort();
        await expect(first).rejects.toMatchObject({ code: 'CANCELLED' });
        expect(signal()?.aborted).toBe(false);
        finish();
        const pinned = await second;
        expect(existsSync(pinned.absPath)).toBe(true);
        expect(count()).toBe(1);
        pinned.release();
    });

    it('cancels the download once every job waiting for it is cancelled', async () => {
        const { cache, signal, count } = slowCache(join(dir, 'cache'));
        const a = new AbortController();
        const b = new AbortController();
        const first = cache.ensureNexus(request(a.signal));
        const second = cache.ensureNexus(request(b.signal));
        await bothJoined(count);
        a.abort();
        expect(signal()?.aborted).toBe(false);
        b.abort();
        expect(signal()?.aborted).toBe(true);
        await expect(first).rejects.toMatchObject({ code: 'CANCELLED' });
        await expect(second).rejects.toMatchObject({ code: 'CANCELLED' });
    });
});

describe('cache pins and local copies', () => {
    const makeCache = (cacheDir: string) =>
        new ArchiveCache({
            cacheDir: () => cacheDir,
            nexus: { getDownloadUrl: async () => 'https://x.invalid' },
            downloads: { toFile: async () => ({ sizeBytes: 0 }) },
            logger: nullLogger,
        });

    it('keeps an archive an install is using until it is released', async () => {
        const cacheDir = join(dir, 'cache');
        const source = join(dir, 'Mod.zip');
        writeFileSync(source, 'zipdata');
        const cache = makeCache(cacheDir);
        const pinned = await cache.addLocal(source, 'palworld');
        // Not in any manifest yet: clean-up must still leave it alone.
        expect(await cache.deleteUnused(new Map())).toBe(0);
        expect(existsSync(pinned.absPath)).toBe(true);
        await expect(cache.delete(pinned.ref)).rejects.toMatchObject({ code: 'BUSY' });
        pinned.release();
        pinned.release(); // twice is harmless
        expect(await cache.deleteUnused(new Map())).toBe('zipdata'.length);
        expect(existsSync(pinned.absPath)).toBe(false);
    });

    it('re-copies a truncated cached copy and leaves no partial file behind', async () => {
        const cacheDir = join(dir, 'cache');
        const source = join(dir, 'Mod.zip');
        writeFileSync(source, 'full archive data');
        const cache = makeCache(cacheDir);
        const first = await cache.addLocal(source, 'palworld');
        first.release();
        writeFileSync(first.absPath, 'trunc');
        const again = await cache.addLocal(source, 'palworld');
        again.release();
        expect(readFileSync(again.absPath, 'utf8')).toBe('full archive data');
        expect(again.absPath).toBe(join(cacheDir, 'palworld', 'mods', readdirSync(join(cacheDir, 'palworld', 'mods'))[0] ?? ''));
        expect(readdirSync(join(cacheDir, 'palworld', 'mods'))).toEqual([expect.stringMatching(/^local-[0-9a-f]{12}-Mod.zip$/)]);
    });

    it('a cancelled copy leaves nothing in the cache', async () => {
        const cacheDir = join(dir, 'cache');
        const source = join(dir, 'Mod.zip');
        writeFileSync(source, 'zipdata');
        const controller = new AbortController();
        controller.abort();
        await expect(makeCache(cacheDir).addLocal(source, 'palworld', controller.signal)).rejects.toMatchObject({ code: 'CANCELLED' });
        expect(existsSync(join(cacheDir, 'palworld', 'mods')) ? readdirSync(join(cacheDir, 'palworld', 'mods')) : []).toEqual([]);
    });
});

describe('keys', () => {
    it('builds local slugs that satisfy the contract pattern', () => {
        expect(localSlug('Cool Mod!')).toBe('cool-mod');
        expect(localSlug('  ---  ')).toBe('mod');
        expect(localKey('Ünïcode Name')).toBe('local:unicode-name');
        expect(localSlug('x'.repeat(500))).toHaveLength(121);
    });

    it('never ends a slug in a dot or dash: Windows would fold "mod." and "mod" into one folder', () => {
        expect(localSlug('mod.')).toBe('mod');
        expect(localKey('Mod...')).toBe(localKey('mod'));
        expect(localSlug('v1.0.')).toBe('v1.0');
        expect(localSlug('a.-.-')).toBe('a');
        expect(localSlug(`${'x'.repeat(120)}.yz`)).toBe('x'.repeat(120));
        expect(localSlug('...')).toBe('mod');
        for (const name of ['mod.', 'a.-.-', '...', `${'x'.repeat(120)}.yz`]) expect(localKey(name)).toMatch(MOD_KEY_PATTERN);
    });

    it('derives names from archive file names', () => {
        expect(nameFromFileName('DekPalDetails-489-2-3-1719888927.zip', 489)).toBe('DekPalDetails');
        expect(nameFromFileName('Some_Mod.7z')).toBe('Some Mod');
        expect(nameFromFileName('.zip', 5)).toBe('Mod 5');
    });
});

describe('collection parsing', () => {
    const collection = (over: Record<string, unknown> = {}) => ({
        format: 'ue-mod-hub.collection',
        version: 1,
        gameKey: 'palworld',
        info: { name: 'Co-op Night', description: 'For Friday.', author: 'Dekita', version: '1.2' },
        loaders: [{ kind: 'ue4ss', version: 'v3.0.1' }],
        mods: [
            { modId: 1, fileId: 2, name: 'One', version: '1.0', enabled: true },
            { modId: 3, fileId: 4, enabled: false },
        ],
        ...over,
    });

    it('parses a collection file', () => {
        expect(parseCollection(JSON.stringify(collection()))).toEqual({
            gameKey: 'palworld',
            info: { name: 'Co-op Night', description: 'For Friday.', author: 'Dekita', version: '1.2' },
            loaders: [{ kind: 'ue4ss', version: 'v3.0.1' }],
            mods: [
                { modId: 1, fileId: 2, name: 'One', version: '1.0', enabled: true },
                { modId: 3, fileId: 4, enabled: false },
            ],
            local: [],
        });
        // Only the name is required of what a collection says about itself.
        expect(parseCollection(JSON.stringify(collection({ info: { name: 'Bare' }, loaders: undefined })))).toMatchObject({
            info: { name: 'Bare', description: '', author: '', version: '' },
            loaders: [],
        });
    });

    it('is strict about a collection file: unknown fields, wrong types and sizes over the limits are refused', () => {
        const refused = (over: Record<string, unknown>) => expect(() => parseCollection(JSON.stringify(collection(over)))).toThrow(expect.objectContaining({ code: 'INVALID_ARGS' }));
        refused({ extra: 1 });
        refused({ version: 2 });
        refused({ info: { name: '' } });
        refused({ info: { name: 'x'.repeat(81) } });
        refused({ info: { name: 'ok', description: 'x'.repeat(2001) } });
        refused({ info: { name: 'ok', author: 'x'.repeat(61) } });
        refused({ info: { name: 'ok', homepage: 'https://example.invalid' } });
        refused({ loaders: [{ kind: 'bepinex', version: '1' }] });
        refused({ loaders: [{ kind: 'ue4ss', version: '1', url: 'https://example.invalid/x.zip' }] });
        refused({ mods: [{ modId: 1, fileId: 2 }] });
        refused({ mods: [{ modId: '1', fileId: 2, enabled: true }] });
        refused({ mods: [{ modId: 1, fileId: 2, enabled: true, path: '..\\..\\x' }] });
        refused({ mods: [{ modId: -1, fileId: 2, enabled: true }] });
        refused({ mods: Array.from({ length: 1001 }, (_, i) => ({ modId: i + 1, fileId: 1, enabled: true })) });
        // A name that is nothing but invisible characters is no name.
        refused({ info: { name: '\u202e\u200b' } });
    });

    it('cleans the text a stranger wrote: control and text-reordering characters go, the description keeps its lines', () => {
        const parsed = parseCollection(
            JSON.stringify(
                collection({
                    info: { name: 'Safe\u202Egpj.exe\nname', description: 'line one\r\n\u0007line\u200b two\n\n\n\nend', author: '\u2066Dek\u2069ita\t!', version: '1\u00000' },
                    loaders: [
                        { kind: 'ue4ss', version: 'v3\u202e.0' },
                        { kind: 'ue4ss', version: 'second' },
                    ],
                    mods: [
                        { modId: 1, fileId: 2, name: 'Mod\u202E\nName', version: '\u200b', enabled: true },
                        { modId: 1, fileId: 2, name: 'Again', enabled: false },
                        { modId: 1, fileId: 3, enabled: true },
                    ],
                }),
            ),
        );
        expect(parsed.info).toEqual({ name: 'Safegpj.exe name', description: 'line one\nline two\n\nend', author: 'Dekita !', version: '1 0' });
        expect(parsed.loaders).toEqual([{ kind: 'ue4ss', version: 'v3.0' }]);
        // The same file twice is one entry; another file of the page is its own.
        expect(parsed.mods).toEqual([
            { modId: 1, fileId: 2, name: 'Mod Name', enabled: true },
            { modId: 1, fileId: 3, enabled: true },
        ]);
    });

    it('reads the mod list format as a collection without the extra information', () => {
        expect(parseCollection(JSON.stringify({ format: 'ue-mod-hub.modlist', version: 1, gameKey: 'palworld', mods: [{ modId: 1, fileId: 2 }] }))).toEqual({
            gameKey: 'palworld',
            info: null,
            loaders: [],
            mods: [{ modId: 1, fileId: 2 }],
            local: [],
        });
    });

    it('reads the legacy export format the same way', () => {
        const legacy = [{ name: 'Pal Details (UI)', mod_id: 489, author: 'DekitaRPG', version: '2.3', file_id: 6181, file_name: 'DekPalDetails-489.zip' }];
        expect(parseCollection(`\uFEFF${JSON.stringify(legacy)}`)).toEqual({
            gameKey: null,
            info: null,
            loaders: [],
            mods: [{ modId: 489, fileId: 6181, name: 'Pal Details (UI)', version: '2.3', fileName: 'DekPalDetails-489.zip' }],
            local: [],
        });
    });

    it('rejects anything else', () => {
        expect(() => parseCollection('[]')).toThrow();
        expect(() => parseCollection('[{"mod_id":-1,"file_id":2}]')).toThrow();
        expect(() => parseCollection('{')).toThrow();
    });

    it('writes a file that reads back the same, without the mods that have no Nexus file', () => {
        const source = parseCollection(JSON.stringify(collection()));
        const file = buildCollectionFile('palworld', { ...source, mods: [...source.mods, { modId: 9, fileId: null, enabled: true }] });
        expect(file.mods).toEqual([
            { modId: 1, fileId: 2, name: 'One', version: '1.0', enabled: true },
            { modId: 3, fileId: 4, enabled: false },
        ]);
        expect(parseCollection(JSON.stringify(file))).toEqual(source);
    });

    it('names the file after the collection where that makes a file name', () => {
        expect(collectionFileName('Co-op Night', 'palworld-collection')).toBe('Co-op Night.json');
        expect(collectionFileName('a/b\\c: "d"?* <e>|f.', 'x')).toBe('a b c d e f.json');
        expect(collectionFileName('..', 'palworld-collection')).toBe('palworld-collection.json');
        expect(collectionFileName('CON', 'palworld-collection')).toBe('palworld-collection.json');
        expect(collectionFileName('x'.repeat(200), 'f')).toBe(`${'x'.repeat(80)}.json`);
    });

    it('expires stored plans', () => {
        let now = 0;
        const store = new PlanStore(1000, () => now);
        const plan = store.create({ gameId: 'g', title: 't', items: [], entries: [] });
        expect(store.get(plan.planId).plan).toBe(plan);
        now = 2000;
        expect(() => store.get(plan.planId)).toThrow(expect.objectContaining({ code: 'NOT_FOUND' }));
    });
});

describe('updates', () => {
    const file = (fileId: number, version: string, category: NexusFile['category'], day: number): NexusFile => ({
        fileId,
        name: '',
        fileName: `${fileId}.zip`,
        version,
        category,
        isPrimary: false,
        sizeBytes: 1,
        uploadedAt: new Date(2024, 0, day).toISOString(),
        description: '',
        changelogHtml: null,
    });

    it('compares versions numerically', () => {
        expect(compareVersions('1.10', '1.9')).toBe(1);
        expect(compareVersions('2.0', '1.99.9')).toBe(1);
        expect(compareVersions('v1.2', '1.2.0')).toBe(0);
        expect(compareVersions('1.2', '1.3')).toBe(-1);
    });

    it('compares part by part, never running digits together across a separator', () => {
        // "0-rc1" used to read as 01, making 1.0-rc1 equal to 1.1
        expect(compareVersions('1.0-rc1', '1.1')).toBe(-1);
        expect(compareVersions('1.0-rc1', '1.0')).toBe(-1);
        expect(compareVersions('1.0', '1.0-rc1')).toBe(1);
        expect(compareVersions('1.0-rc2', '1.0-rc1')).toBe(1);
        expect(compareVersions('1.0-beta', '1.0-rc1')).not.toBe(0);
        expect(compareVersions('1.2.3-beta4', '1.2.3')).toBe(-1);
        expect(compareVersions('1.0b', '1.0')).toBe(1);
        expect(compareVersions('1.0b', '1.1')).toBe(-1);
        expect(compareVersions('1.0.1', '1.0b')).toBe(1);
        expect(compareVersions('2024-01-05', '2024-02-01')).toBe(-1);
        expect(compareVersions('1.0.0.0', '1')).toBe(0);
        expect(compareVersions('', '')).toBe(0);
        expect(compareVersions('', '1')).toBe(-1);
    });

    it('picks the newest main file', () => {
        expect(newestMainFile([file(1, '1', 'main', 1), file(2, '2', 'optional', 5), file(3, '1.5', 'main', 3)])?.fileId).toBe(3);
        expect(newestMainFile([file(2, '2', 'optional', 5)])).toBeNull();
    });

    it('reports an update only for a newer or replacing main file', () => {
        const files = [file(1, '1.0', 'old', 1), file(2, '1.1', 'main', 2)];
        expect(findUpdate(files, { fileId: 1, version: '1.0' })?.fileId).toBe(2);
        expect(findUpdate(files, { fileId: 2, version: '1.1' })).toBeNull();
        // Installed an optional/newer file: the main one is older, no update.
        expect(findUpdate([file(1, '1.0', 'main', 1), file(5, '2.0', 'optional', 9)], { fileId: 5, version: '2.0' })).toBeNull();
        // Same version re-uploaded as a new main file while the old one was archived.
        expect(findUpdate([file(1, '1.0', 'archived', 1), file(2, '1.0', 'main', 2)], { fileId: 1, version: '1.0' })?.fileId).toBe(2);
        // Installed file removed from Nexus entirely.
        expect(findUpdate([file(2, '1.0', 'main', 2)], { fileId: 1, version: '1.0' })?.fileId).toBe(2);
    });
});

describe('KeyedMutex', () => {
    it('serialises per key and keeps going after failures', async () => {
        const mutex = new KeyedMutex();
        const order: string[] = [];
        const slow = (label: string, ms: number, fail = false) => async () => {
            order.push(`start ${label}`);
            await new Promise((r) => setTimeout(r, ms));
            order.push(`end ${label}`);
            if (fail) throw new Error(label);
        };
        await Promise.allSettled([mutex.run('g', slow('a', 20, true)), mutex.run('g', slow('b', 1)), mutex.run('other', slow('c', 1))]);
        expect(order.indexOf('end a')).toBeLessThan(order.indexOf('start b'));
        expect(order.indexOf('start c')).toBeLessThan(order.indexOf('end a'));
    });
});
