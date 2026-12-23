/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/available.test.ts
*
* Tests for getting an available game config: Nexus Mods first (download with Premium, else its
* page), GitHub only when it is not there, and every download checked before it is offered.
*
*/
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@shared/errors';
import type { GameConfigArchiveInfo, NexusFile, NexusState } from '@shared/types';
import type { Core } from '../core';
import { nullLogger } from '../base/logger';
import { makeTempDir } from '../testing/fake-core';
import { createAvailableConfigs, pickConfigFile } from './available';
import type { ConfigIndexEntry } from './catalog/config-index';

const ZIP = 'zip bytes';
const SHA = createHash('sha256').update(ZIP).digest('hex');
const file = (over: Partial<NexusFile>): NexusFile => ({ fileId: 1, name: 'f', fileName: 'Config-12-1.zip', version: '1', category: 'main', isPrimary: false, sizeBytes: 1, uploadedAt: '2026-01-01', description: '', changelogHtml: null, ...over });

let temp: { dir: string; cleanup: () => void };
beforeEach(() => {
    temp = makeTempDir('available');
});
afterEach(() => temp.cleanup());

function setup(entries: ConfigIndexEntry[], options: { premium?: boolean; hasKey?: boolean; nexusFiles?: () => Promise<NexusFile[]>; archiveKey?: string } = {}) {
    const downloaded: string[] = [];
    const opened: string[] = [];
    const imported: string[] = [];
    const nexus = {
        state: (): NexusState => ({ hasKey: options.hasKey ?? true, account: options.premium ? { isPremium: true } : { isPremium: false } }) as NexusState,
        getFiles: vi.fn(options.nexusFiles ?? (async () => [file({ fileId: 5, isPrimary: true })])),
        getDownloadUrl: vi.fn(async (_slug: string, _mod: number, fileId: number) => `https://cdn.nexusmods.com/${fileId}`),
    };
    const core = {
        paths: { tempDir: temp.dir },
        logger: nullLogger,
        nexus,
        downloads: {
            toFile: async (url: string, path: string) => {
                downloaded.push(url);
                writeFileSync(path, url.includes('tampered') ? 'other bytes' : ZIP);
                return { sizeBytes: ZIP.length };
            },
        },
    } as unknown as Pick<Core, 'paths' | 'logger' | 'downloads' | 'nexus'>;
    const info = (path: string, key: string): GameConfigArchiveInfo => ({ path, key, name: key, exists: false, downloads: { settings: [], files: [], patches: [], sources: [] } as unknown as GameConfigArchiveInfo['downloads'] });
    const available = createAvailableConfigs(core, {
        index: { entries: async () => entries, entry: async (key) => entries.find((e) => e.key === key) ?? null },
        configs: {
            inspectArchive: async (path) => info(path, options.archiveKey ?? entries[0]!.key),
            importArchive: async (path) => {
                imported.push(path);
                return info(path, entries[0]!.key);
            },
        },
        installedKeys: () => new Set(['installed-game']),
        openExternal: async (url) => void opened.push(url),
    });
    return { available, downloaded, opened, imported, nexus };
}

const onNexus: ConfigIndexEntry = { key: 'palworld', name: 'Palworld', nexus: { game: 'palworld', modId: 12 }, github: null, picture: null };
const github = { url: 'https://github.com/dekita/ue-mod-hub/releases/download/configs/palworld.zip', sha256: SHA };
const leftovers = () => readdirSync(temp.dir).filter((name) => name.startsWith('game-config-'));

describe('createAvailableConfigs', () => {
    it('lists the index, marked installed, with the Nexus Mods page when it is there', async () => {
        const { available } = setup([onNexus, { key: 'installed-game', name: 'Installed', nexus: null, github, picture: null }]);
        expect(await available.list()).toEqual([
            { key: 'palworld', name: 'Palworld', installed: false, nexusUrl: 'https://www.nexusmods.com/palworld/mods/12', github: false, picture: null },
            { key: 'installed-game', name: 'Installed', installed: true, nexusUrl: null, github: true, picture: null },
        ]);
    });

    it('opens the Nexus Mods page without Premium, and downloads nothing', async () => {
        for (const state of [{ premium: false }, { premium: true, hasKey: false }]) {
            const { available, downloaded, opened } = setup([{ ...onNexus, github }], state);
            expect(await available.get('palworld')).toEqual({ kind: 'opened', url: 'https://www.nexusmods.com/palworld/mods/12?tab=files' });
            expect(opened).toHaveLength(1);
            expect(downloaded).toEqual([]);
        }
    });

    it('downloads from Nexus Mods with Premium, holds it until the answer, then installs it', async () => {
        const { available, downloaded, imported } = setup([{ ...onNexus, github }], { premium: true });
        const result = await available.get('palworld');
        expect(result.kind).toBe('archive');
        expect(downloaded).toEqual(['https://cdn.nexusmods.com/5']);
        expect(leftovers()).toHaveLength(1);
        await available.install('palworld', false);
        expect(imported).toHaveLength(1);
        expect(leftovers()).toEqual([]);
        await expect(available.install('palworld', false)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('deletes the download when the user says no', async () => {
        const { available } = setup([onNexus], { premium: true });
        await available.get('palworld');
        await available.discard('palworld');
        expect(leftovers()).toEqual([]);
    });

    it('downloads from GitHub only when the config is not on Nexus Mods, or gone from there', async () => {
        const only = setup([{ ...onNexus, nexus: null, github }]);
        expect((await only.available.get('palworld')).kind).toBe('archive');
        expect(only.downloaded).toEqual([github.url]);

        const gone = setup([{ ...onNexus, github }], { premium: true, nexusFiles: async () => [] });
        expect((await gone.available.get('palworld')).kind).toBe('archive');
        expect(gone.downloaded).toEqual([github.url]);

        const down = setup([{ ...onNexus, github }], { premium: true, nexusFiles: async () => Promise.reject(new AppError('NEXUS_ERROR', 'down')) });
        await expect(down.available.get('palworld')).rejects.toMatchObject({ code: 'NEXUS_ERROR' });
        expect(down.downloaded).toEqual([]);
    });

    it('refuses a GitHub download that does not match its SHA-256, and one that is another config', async () => {
        const tampered = setup([{ ...onNexus, nexus: null, github: { ...github, url: `${github.url}?tampered` } }]);
        await expect(tampered.available.get('palworld')).rejects.toMatchObject({ code: 'ARCHIVE_INVALID' });
        expect(leftovers()).toEqual([]);

        const other = setup([{ ...onNexus, nexus: null, github }], { archiveKey: 'tekken8' });
        await expect(other.available.get('palworld')).rejects.toMatchObject({ code: 'ARCHIVE_INVALID' });
        expect(leftovers()).toEqual([]);
        expect(existsSync(temp.dir)).toBe(true);
    });

    it('is NOT_FOUND for a key the index does not list', async () => {
        await expect(setup([onNexus]).available.get('tekken8')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
});

describe('pickConfigFile', () => {
    it('takes the primary main file, else the newest main file, else the newest file still listed', () => {
        expect(pickConfigFile([file({ fileId: 1 }), file({ fileId: 2, isPrimary: true, uploadedAt: '2020-01-01' })])?.fileId).toBe(2);
        expect(pickConfigFile([file({ fileId: 1, uploadedAt: '2026-01-01' }), file({ fileId: 2, uploadedAt: '2026-02-01' })])?.fileId).toBe(2);
        expect(pickConfigFile([file({ fileId: 1, category: 'archived' }), file({ fileId: 2, category: 'optional' })])?.fileId).toBe(2);
        expect(pickConfigFile([file({ category: 'old' })])).toBeNull();
    });
});
