import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NexusFile } from '@shared/types';
import { nullLogger } from '../base/logger';
import { ArchiveCache, safeFileName } from './cache';
import { localKey, localSlug, nameFromFileName } from './keys';
import { MANIFEST_FILE, emptyManifest, importLegacyConfig, readManifest, writeManifest } from './manifest';
import type { Manifest } from './manifest';
import { fileContains, hasLogicModMarker } from './marker';
import { PlanStore, parseModList } from './modlist';
import { KeyedMutex } from './mutex';
import type { InstallLayout } from './rules';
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

    it('moves a corrupt manifest aside instead of overwriting it', async () => {
        writeFileSync(join(dir, MANIFEST_FILE), '{"format":"nope"}');
        expect(await readManifest(dir, layout, nullLogger, new Date(5))).toEqual(emptyManifest());
        expect(existsSync(join(dir, `${MANIFEST_FILE}.corrupt-5`))).toBe(true);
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

    it('reads the legacy file only when there is no manifest', async () => {
        const legacy = JSON.stringify({ mods: { '1': { root: join(dir, 'Pal'), version: '1', file_id: 2, file_name: 'a.zip', entries: ['a.pak'] } } });
        writeFileSync(join(dir, 'palhub.config.json'), legacy);
        expect((await readManifest(dir, layout, nullLogger)).mods).toHaveLength(1);
        expect(existsSync(join(dir, MANIFEST_FILE))).toBe(false);
        await writeManifest(dir, emptyManifest());
        expect((await readManifest(dir, layout, nullLogger)).mods).toHaveLength(0);
        expect(readFileSync(join(dir, 'palhub.config.json'), 'utf8')).toBe(legacy);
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
        expect(await cache.deleteUnused(inUse)).toBe(5);
        expect(existsSync(join(cacheDir, 'archives', 'local', 'abc-a.zip'))).toBe(true);
        expect(existsSync(join(cacheDir, 'old.zip'))).toBe(false);
        expect(existsSync(join(cacheDir, 'unrelated.zip'))).toBe(true);
        expect(() => cache.absPath('../outside.zip')).toThrow();
    });
});

describe('keys', () => {
    it('builds local slugs that satisfy the contract pattern', () => {
        expect(localSlug('Cool Mod!')).toBe('cool-mod');
        expect(localSlug('  ---  ')).toBe('mod');
        expect(localKey('Ünïcode Name')).toBe('local:unicode-name');
        expect(localSlug('x'.repeat(500))).toHaveLength(121);
    });

    it('derives names from archive file names', () => {
        expect(nameFromFileName('DekPalDetails-489-2-3-1719888927.zip', 489)).toBe('DekPalDetails');
        expect(nameFromFileName('Some_Mod.7z')).toBe('Some Mod');
        expect(nameFromFileName('.zip', 5)).toBe('Mod 5');
    });
});

describe('mod list parsing', () => {
    it('parses the current format', () => {
        expect(parseModList(JSON.stringify({ format: 'ue-mod-hub.modlist', version: 1, gameKey: 'palworld', mods: [{ modId: 1, fileId: 2 }] }))).toEqual({
            gameKey: 'palworld',
            entries: [{ modId: 1, fileId: 2 }],
        });
    });

    it('parses the legacy export format', () => {
        const legacy = [{ name: 'Pal Details (UI)', mod_id: 489, author: 'DekitaRPG', version: '2.3', file_id: 6181, file_name: 'DekPalDetails-489.zip' }];
        expect(parseModList(`﻿${JSON.stringify(legacy)}`)).toEqual({
            gameKey: null,
            entries: [{ modId: 489, fileId: 6181, name: 'Pal Details (UI)', version: '2.3', fileName: 'DekPalDetails-489.zip' }],
        });
    });

    it('rejects anything else', () => {
        expect(() => parseModList('[]')).toThrow();
        expect(() => parseModList('[{"mod_id":-1,"file_id":2}]')).toThrow();
        expect(() => parseModList('{')).toThrow();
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
