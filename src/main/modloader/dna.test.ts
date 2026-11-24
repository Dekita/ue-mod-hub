import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ModloaderSpec } from '@shared/types';
import type { NexusService, ResolvedGame } from '../core';
import { GAME_CATALOG } from '../games/testing/builtin-catalog';
import { createFakeCore, makeTempDir, writeTree } from '../games/testing/fake-core';
import type { FakeCore } from '../games/testing/fake-core';
import { findDnaTree } from './drivers';
import { BACKUP_DIR, RECORD_FILE } from './record';
import { createModloaderManager } from './service';
import type { ModloaderManager } from './service';
import { nexusState, release, resolvedGame } from './testing';

let temp: { dir: string; cleanup: () => void };
let fake: FakeCore;
let manager: ModloaderManager;
let game: ResolvedGame;
let root: string;

const DNA_SPEC: ModloaderSpec = { kind: 'dna', required: false, sources: [{ type: 'github', repo: 'owner/dna', asset: '^DNA-.+-StellarBlade\\.zip$' }], patches: {}, settings: {} };
const API = 'https://api.github.com/repos/owner/dna/releases/latest';

/** What DNA's Tools/package_release.py writes: player texts at the top, the release inside an SB folder. */
const releaseZip = (version: string, extra: Record<string, string> = {}): Record<string, string> => ({
    'README.txt': 'DNA:UE FOR STELLAR BLADE',
    'THIRD-PARTY-NOTICES.txt': 'licences',
    'cns-readme.txt': 'cns',
    'SB/Binaries/Win64/version.dll': `loader ${version}`,
    'SB/DNA/DNA.dll': `core ${version}`,
    'SB/DNA/DNA.schema.jsonc': '{}',
    'SB/DNA/THIRD-PARTY-NOTICES.txt': 'licences',
    'SB/DNA/Profiles/StellarBlade.Steam.json': '{ "executable": "SB-Win64-Shipping.exe" }',
    'SB/DNA/Core/ConfigMenu/ConfigMenu.dll': 'menu',
    'SB/DNA/Core/DataPatcher/DataPatcher.dll': 'patcher',
    'SB/DNA/Patches/StellarBladeTuner/manifest.json': '{}',
    'SB/DNA/Patches/StellarBladeTuner/eve.jsonc': '{}',
    'SB/Content/Paks/~mods/CustomNanosuitSystem/DekCNS-Default.dekcns.json': '[]',
    ...extra,
});

function publish(version: string, files: Record<string, string>): void {
    const asset = `DNA-${version}-StellarBlade.zip`;
    fake.remote.set(API, release(`v${version}`, `DNA-${version}-StellarBlade-symbols.zip`, asset));
    fake.remote.set(`https://github.com/o/r/releases/download/v${version}/${asset}`, 'zip');
    fake.archives.set(join(fake.settings.cacheDir, 'modloader', 'dna', `github-v${version}-${asset}`), files);
}

beforeEach(async () => {
    temp = makeTempDir('dna');
    fake = createFakeCore(temp.dir);
    root = join(temp.dir, 'StellarBlade');
    writeTree(root, { 'SB.exe': '', 'SB/Binaries/Win64/SB-Win64-Shipping.exe': 'game', 'SB/Content/Paks/pakchunk0.pak': '' });
    const definition = GAME_CATALOG.find((g) => g.key === 'stellar-blade')!;
    game = await resolvedGame(definition, 'game', 'steam', root, [...definition.variants.game!.modloaders, DNA_SPEC]);
    fake.core.games = {
        resolve: async () => game,
        refresh: async () => undefined,
        list: async () => [],
        catalog: () => [],
        findByNexusSlug: async () => null,
        launch: async () => undefined,
    };
    fake.core.nexus = { state: () => nexusState(false), pendingNxm: () => [], takeNxmToken: () => null } as unknown as NexusService;
    manager = createModloaderManager(fake.core);
    publish('1.0', releaseZip('1.0', { 'SB/DNA/Mods/DekCNS/DekCNS.dll': 'cns 1.0', 'SB/DNA/Mods/DekCNS/manifest.json': '{}' }));
});
afterEach(() => temp.cleanup());

const sb = (...parts: string[]) => join(root, 'SB', ...parts);
const read = (...parts: string[]) => readFileSync(sb(...parts), 'utf8');
const dnaStatus = async () => (await manager.status(game)).find((s) => s.kind === 'dna');
const record = () => JSON.parse(readFileSync(join(root, RECORD_FILE), 'utf8'));
const install = async () => (await manager.install(game.id, 'dna')).done;
/** Log lines of every job so far. */
const jobLogs = () =>
    fake.core.jobs
        .list()
        .flatMap((job) => job.log.map((line) => line.text))
        .join('\n');

describe('DNA:UE driver', () => {
    it('merges the release project tree into the game, leaves the top-level texts out, and records it', async () => {
        expect((await manager.status(game)).map((s) => s.kind)).toEqual(['ue4ss', 'dna']);
        expect(await dnaStatus()).toEqual({ kind: 'dna', state: 'notInstalled', required: false, installedVersion: null, installedFrom: null, external: false, needsNexusLink: false, nexusUrl: null });
        await install();

        expect(read('Binaries', 'Win64', 'version.dll')).toBe('loader 1.0');
        expect(read('DNA', 'DNA.dll')).toBe('core 1.0');
        expect(read('DNA', 'Mods', 'DekCNS', 'DekCNS.dll')).toBe('cns 1.0');
        expect(read('Content', 'Paks', '~mods', 'CustomNanosuitSystem', 'DekCNS-Default.dekcns.json')).toBe('[]');
        expect(existsSync(join(root, 'README.txt'))).toBe(false);
        expect(existsSync(sb('README.txt'))).toBe(false);
        expect(existsSync(join(root, BACKUP_DIR))).toBe(false);
        expect(record().loaders.dna).toMatchObject({ installedVersion: 'v1.0', installedFrom: 'github', backups: [] });
        expect(record().loaders.dna.dirs).toEqual(expect.arrayContaining(['SB/DNA', 'SB/DNA/Mods/DekCNS', 'SB/Content/Paks/~mods']));
        expect(await dnaStatus()).toMatchObject({ state: 'installed', installedVersion: 'v1.0', installedFrom: 'github', external: false });
        expect((await manager.status(game)).find((s) => s.kind === 'ue4ss')).toMatchObject({ state: 'notInstalled' });
    });

    it("backs up another tool's version.dll, says so, and restores it on uninstall", async () => {
        writeTree(sb('Binaries', 'Win64'), { 'version.dll': 'other tool' });
        await install();
        expect(read('Binaries', 'Win64', 'version.dll')).toBe('loader 1.0');
        expect(readFileSync(join(root, BACKUP_DIR, 'dna', 'SB', 'Binaries', 'Win64', 'version.dll'), 'utf8')).toBe('other tool');
        expect(record().loaders.dna.backups).toEqual([{ path: 'SB/Binaries/Win64/version.dll', backup: `${BACKUP_DIR}/dna/SB/Binaries/Win64/version.dll` }]);
        expect(jobLogs()).toContain("Another tool's version.dll was replaced; it is restored if you uninstall DNA");

        // An upgrade keeps the saved original.
        publish('1.1', releaseZip('1.1'));
        await install();
        expect(record().loaders.dna.backups).toHaveLength(1);

        await manager.uninstall(game.id, 'dna');
        expect(read('Binaries', 'Win64', 'version.dll')).toBe('other tool');
        expect(existsSync(join(root, BACKUP_DIR))).toBe(false);
        expect(existsSync(join(root, RECORD_FILE))).toBe(false);
    });

    it('upgrades: removes files the new version dropped, keeps DNA\\Saved and mods the user added', async () => {
        await install();
        writeTree(sb('DNA'), {
            'Saved/DNA.jsonc': 'my settings',
            'Saved/Mods/DekCNS/config.jsonc': 'my cns',
            'Mods/UserMod/UserMod.dll': 'mine',
            'Patches/UserPatch/a.jsonc': 'mine',
            'Mods/DekCNS/presets.json': 'made in game',
        });
        publish('2.0', releaseZip('2.0', { 'SB/DNA/Core/FPSOverlay/FPSOverlay.dll': 'fps', 'SB/DNA/Saved/DNA.jsonc': 'shipped defaults' }));
        await install();

        expect(read('Binaries', 'Win64', 'version.dll')).toBe('loader 2.0');
        expect(read('DNA', 'Core', 'FPSOverlay', 'FPSOverlay.dll')).toBe('fps');
        expect(existsSync(sb('DNA', 'Mods', 'DekCNS', 'DekCNS.dll'))).toBe(false);
        expect(read('DNA', 'Mods', 'DekCNS', 'presets.json')).toBe('made in game');
        expect(read('DNA', 'Saved', 'DNA.jsonc')).toBe('my settings');
        expect(read('DNA', 'Saved', 'Mods', 'DekCNS', 'config.jsonc')).toBe('my cns');
        expect(read('DNA', 'Mods', 'UserMod', 'UserMod.dll')).toBe('mine');
        expect(read('DNA', 'Patches', 'UserPatch', 'a.jsonc')).toBe('mine');
        expect(record().loaders.dna.installedVersion).toBe('v2.0');
        expect(record().loaders.dna.files).not.toContain('SB/DNA/Mods/DekCNS/DekCNS.dll');
        expect(record().loaders.dna.files.some((f: string) => f.includes('/Saved/'))).toBe(false);
        expect(jobLogs()).toContain('Skipped 1 file(s) under DNA\\Saved');
    });

    it('uninstalls only recorded files, keeps Saved and user mods, and removes folders that became empty', async () => {
        await install();
        writeTree(sb('DNA'), { 'Saved/DNA.log': 'log', 'Mods/UserMod/UserMod.dll': 'mine' });
        await manager.uninstall(game.id, 'dna');
        expect(existsSync(sb('Binaries', 'Win64', 'version.dll'))).toBe(false);
        expect(existsSync(sb('DNA', 'DNA.dll'))).toBe(false);
        expect(existsSync(sb('DNA', 'Core'))).toBe(false);
        expect(existsSync(sb('DNA', 'Profiles'))).toBe(false);
        expect(existsSync(sb('DNA', 'Patches'))).toBe(false);
        expect(existsSync(sb('DNA', 'Mods', 'DekCNS'))).toBe(false);
        expect(existsSync(sb('Content', 'Paks', '~mods'))).toBe(false);
        expect(read('DNA', 'Saved', 'DNA.log')).toBe('log');
        expect(read('DNA', 'Mods', 'UserMod', 'UserMod.dll')).toBe('mine');
        expect(read('Binaries', 'Win64', 'SB-Win64-Shipping.exe')).toBe('game');
        expect(existsSync(sb('Content', 'Paks', 'pakchunk0.pak'))).toBe(true);
        expect(await dnaStatus()).toMatchObject({ state: 'notInstalled', external: false });
        await expect(manager.uninstall(game.id, 'dna')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('rolls back a failed install, putting the foreign version.dll back', async () => {
        writeTree(sb('Binaries', 'Win64'), { 'version.dll': 'other tool' });
        game = { ...game, modloaderSpecs: [{ ...DNA_SPEC, patches: { 'SB/DNA/Profiles/fix.json': 'https://example.com/missing.json' } }] };
        await expect(install()).rejects.toMatchObject({ code: 'NETWORK' });
        expect(read('Binaries', 'Win64', 'version.dll')).toBe('other tool');
        expect(existsSync(sb('DNA'))).toBe(false);
        expect(existsSync(join(root, BACKUP_DIR))).toBe(false);
        expect(existsSync(join(root, RECORD_FILE))).toBe(false);
    });

    it('rolls back a failed upgrade to the previous version', async () => {
        await install();
        publish('2.0', releaseZip('2.0'));
        game = { ...game, modloaderSpecs: [{ ...DNA_SPEC, patches: { 'SB/DNA/x.json': 'https://example.com/missing.json' } }] };
        await expect(install()).rejects.toMatchObject({ code: 'NETWORK' });
        expect(read('Binaries', 'Win64', 'version.dll')).toBe('loader 1.0');
        expect(read('DNA', 'Mods', 'DekCNS', 'DekCNS.dll')).toBe('cns 1.0');
        expect(record().loaders.dna.installedVersion).toBe('v1.0');
    });

    it('detects a DNA it did not install, overwrites it without backing up its version.dll, and will not uninstall it', async () => {
        writeTree(sb(), { 'Binaries/Win64/version.dll': 'dna by hand', 'DNA/DNA.dll': 'by hand' });
        expect(await dnaStatus()).toMatchObject({ state: 'installed', external: true, installedVersion: null });
        await expect(manager.uninstall(game.id, 'dna')).rejects.toMatchObject({ code: 'UNSUPPORTED' });
        await install();
        expect(jobLogs()).toContain('DNA:UE files not installed by the app were found');
        expect(existsSync(join(root, BACKUP_DIR))).toBe(false);
        expect(await dnaStatus()).toMatchObject({ state: 'installed', external: false, installedVersion: 'v1.0' });
    });

    it('refuses an archive that is not a DNA release, and drops nothing into the game', async () => {
        publish('3.0', { 'README.txt': 'x', 'Other/thing.dll': 'x' });
        await expect(install()).rejects.toMatchObject({ code: 'ARCHIVE_INVALID' });
        expect(readdirSync(sb()).sort()).toEqual(['Binaries', 'Content']);
    });
});

describe('DNA:UE from Nexus Mods', () => {
    const NEXUS_SPEC: ModloaderSpec = { ...DNA_SPEC, sources: [{ type: 'nexus', game: 'site', modId: 42 }] };
    const pending = [
        { token: 'good', gameSlug: 'site', modId: 42, fileId: 5, gameId: null, modloaderKind: 'dna' as const, receivedAt: '' },
        { token: 'other', gameSlug: 'site', modId: 7, fileId: 1, gameId: null, modloaderKind: null, receivedAt: '' },
    ];
    let taken: string[];
    let urlCalls: unknown[][];

    beforeEach(() => {
        taken = [];
        urlCalls = [];
        game = { ...game, modloaderSpecs: [NEXUS_SPEC] };
        fake.core.nexus = {
            state: () => nexusState(false),
            pendingNxm: () => pending,
            takeNxmToken: (token: string) => {
                taken.push(token);
                const request = pending.find((p) => p.token === token);
                return request ? { gameSlug: request.gameSlug, modId: request.modId, fileId: request.fileId, key: 'secret', expires: 9_999_999_999 } : null;
            },
            getFiles: async () => [
                { fileId: 5, name: 'DNA', fileName: 'DNA-1.2-StellarBlade-42-1-2.zip', version: '1.2', category: 'main', isPrimary: true, sizeBytes: 1, uploadedAt: null, description: '', changelogHtml: null },
            ],
            getDownloadUrl: async (...args: unknown[]) => {
                urlCalls.push(args);
                return 'https://cdn.example.com/dna.zip';
            },
        } as unknown as NexusService;
        fake.remote.set('https://cdn.example.com/dna.zip', 'zip');
        fake.archives.set(join(fake.settings.cacheDir, 'modloader', 'dna', 'nexus-5-DNA-1.2-StellarBlade-42-1-2.zip'), releaseZip('1.2'));
    });

    it('tells the UI up front that a non-Premium account needs the Mod manager download link', async () => {
        expect(await dnaStatus()).toMatchObject({ needsNexusLink: true, nexusUrl: 'https://www.nexusmods.com/site/mods/42?tab=files' });
        await expect(install()).rejects.toMatchObject({ code: 'NEXUS_PREMIUM_REQUIRED', message: expect.stringContaining('Mod manager download') });
    });

    it('installs with an nxm token for its page, using the link file and key', async () => {
        await (await manager.install(game.id, 'dna', 'good')).done;
        expect(taken).toEqual(['good']);
        expect(urlCalls).toEqual([['site', 42, 5, { key: 'secret', expires: 9_999_999_999 }]]);
        expect(read('DNA', 'DNA.dll')).toBe('core 1.2');
        expect(await dnaStatus()).toMatchObject({ state: 'installed', installedVersion: '1.2', installedFrom: 'nexus' });
    });

    it('refuses a token for another page without consuming it, and an unknown token', async () => {
        await expect(manager.install(game.id, 'dna', 'other')).rejects.toMatchObject({ code: 'INVALID_ARGS' });
        await expect(manager.install(game.id, 'dna', 'gone')).rejects.toMatchObject({ code: 'NOT_FOUND' });
        expect(taken).toEqual([]);
        // The busy flag was released.
        await expect(manager.install(game.id, 'dna', 'other')).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    });
});

describe('findDnaTree', () => {
    it('finds the project folder by name or by its Binaries + DNA folders, under wrappers', async () => {
        const dir = join(temp.dir, 'x');
        writeTree(dir, { 'a/README.txt': '', 'a/DNA-1.0/SB/DNA/DNA.dll': '', 'b/Release/Binaries/Win64/version.dll': '', 'b/Release/DNA/DNA.dll': '', 'c/SB/Other/x': '' });
        expect(await findDnaTree(join(dir, 'a'), 'SB')).toBe(join(dir, 'a', 'DNA-1.0', 'SB'));
        expect(await findDnaTree(join(dir, 'b'), 'SB')).toBe(join(dir, 'b', 'Release'));
        expect(await findDnaTree(join(dir, 'b', 'Release'), 'SB')).toBe(join(dir, 'b', 'Release'));
        expect(await findDnaTree(join(dir, 'c'), 'SB')).toBeNull();
    });
});
