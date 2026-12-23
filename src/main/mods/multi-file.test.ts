/*
 * Several files from one Nexus mod page: which key a file installs under, how collections plan them,
 * and how a file installed next to the main one finds its updates.
 */
import { describe, expect, it } from 'vitest';
import { MOD_KEY_PATTERN } from '@shared/contract';
import type { NexusFile } from '@shared/types';
import { nexusSlotKey } from './installs';
import { buildPlanItems } from './lists/modlist';
import type { ModRecord } from './store/manifest';
import { isExtraFileKey, nexusKey } from './store/keys';
import { findFileUpdate } from './updates';

const file = (fileId: number, name: string, category: NexusFile['category'] = 'main', version = '1.0'): NexusFile => ({
    fileId,
    name,
    fileName: `${name}-${fileId}.zip`,
    version,
    category,
    isPrimary: false,
    sizeBytes: 1,
    uploadedAt: `2026-01-${String(fileId % 28 + 1).padStart(2, '0')}T00:00:00Z`,
    description: '',
    changelogHtml: null,
});

const record = (key: string, modId: number, fileId: number, name = key): ModRecord => ({ key, nexus: { modId, fileId }, name, version: '1.0', enabled: true }) as unknown as ModRecord;

describe('mod keys', () => {
    it('allow a file next to the main one', () => {
        expect(nexusKey(5)).toBe('nexus:5');
        expect(nexusKey(5, 9)).toBe('nexus:5:9');
        expect(MOD_KEY_PATTERN.test('nexus:5:9')).toBe(true);
        expect(MOD_KEY_PATTERN.test('nexus:5:')).toBe(false);
        expect(isExtraFileKey('nexus:5:9')).toBe(true);
        expect(isExtraFileKey('nexus:5')).toBe(false);
    });
});

describe('nexusSlotKey', () => {
    const files = [file(1, 'Main'), file(2, 'Main', 'main', '2.0'), file(3, 'Black Outfit'), file(4, 'Optional Patch', 'optional'), file(5, 'Optional Patch', 'optional', '1.1')];

    it('puts the first file in the main slot and replaces it with another main file', () => {
        expect(nexusSlotKey([], 7, files[0]!, files)).toBe('nexus:7');
        expect(nexusSlotKey([record('nexus:7', 7, 1)], 7, files[1]!, files)).toBe('nexus:7');
        expect(nexusSlotKey([record('nexus:7', 7, 1)], 7, files[2]!, files)).toBe('nexus:7');
    });

    it('adds optional files, and main files asked for alongside, next to the main file', () => {
        const installed = [record('nexus:7', 7, 1)];
        expect(nexusSlotKey(installed, 7, files[3]!, files)).toBe('nexus:7:4');
        expect(nexusSlotKey(installed, 7, files[2]!, files, true)).toBe('nexus:7:3');
        // Nothing installed yet: "alongside" has nothing to sit next to.
        expect(nexusSlotKey([], 7, files[2]!, files, true)).toBe('nexus:7');
    });

    it('replaces the same file, or an older upload with the same name', () => {
        const installed = [record('nexus:7', 7, 1), record('nexus:7:4', 7, 4)];
        expect(nexusSlotKey(installed, 7, files[3]!, files)).toBe('nexus:7:4');
        expect(nexusSlotKey(installed, 7, files[4]!, files)).toBe('nexus:7:4');
        // Other mods' records never count.
        expect(nexusSlotKey([record('nexus:8', 8, 4)], 7, files[3]!, files)).toBe('nexus:7:4');
    });
});

describe('findFileUpdate', () => {
    it('finds a newer upload under the same name and ignores old ones', () => {
        const files = [file(4, 'Patch', 'optional', '1.0'), file(5, 'Patch', 'optional', '1.2'), file(6, 'Patch', 'old', '9.0'), file(7, 'Other', 'optional', '5.0')];
        expect(findFileUpdate(files, { fileId: 4, version: '1.0' })?.fileId).toBe(5);
        expect(findFileUpdate(files, { fileId: 5, version: '1.2' })).toBeNull();
        expect(findFileUpdate(files, { fileId: 99, version: '1.0' })).toBeNull();
    });
});

describe('collections with several files of one mod', () => {
    const blocked = () => null;

    it('keeps installed files, installs the others next to the main one and leaves the rest as unlisted', () => {
        const installed = [record('nexus:7', 7, 1, 'Outfits'), record('nexus:7:3', 7, 3, 'Outfits: Black'), record('nexus:9', 9, 90, 'Gone')];
        const items = buildPlanItems(
            [
                { modId: 7, fileId: 1 },
                { modId: 7, fileId: 4 },
            ],
            installed,
            blocked,
        );
        expect(items.map((i) => [i.modKey, i.nexus?.fileId, i.action, i.switch])).toEqual([
            ['nexus:7', 1, 'keep', null],
            ['nexus:7:4', 4, 'install', null],
            ['nexus:7:3', 3, 'unlisted', 'off'],
            ['nexus:9', 90, 'unlisted', 'off'],
        ]);
    });

    it('updates the main file when the listed file is a different one', () => {
        const items = buildPlanItems([{ modId: 7, fileId: 2 }], [record('nexus:7', 7, 1)], blocked);
        expect(items.map((i) => [i.modKey, i.action])).toEqual([['nexus:7', 'update']]);
    });

    it('never updates over a listed file that is installed in the main slot', () => {
        const items = buildPlanItems(
            [
                { modId: 7, fileId: 3 },
                { modId: 7, fileId: 1 },
            ],
            [record('nexus:7', 7, 1)],
            blocked,
        );
        expect(items.map((i) => [i.modKey, i.nexus?.fileId, i.action])).toEqual([
            ['nexus:7:3', 3, 'install'],
            ['nexus:7', 1, 'keep'],
        ]);
    });

    it('says how each mod is switched: listed off, installed off, and an update keeps the mod as the collection wants it', () => {
        const off = { ...record('nexus:8', 8, 80), enabled: false } as ModRecord;
        const items = buildPlanItems(
            [
                { modId: 7, fileId: 1, enabled: false },
                { modId: 8, fileId: 80 },
                { modId: 9, fileId: 91, enabled: false },
                { modId: 10, fileId: 100, enabled: false },
            ],
            [record('nexus:7', 7, 1), off, record('nexus:9', 9, 90)],
            blocked,
        );
        expect(items.map((i) => [i.modKey, i.action, i.enabled, i.switch])).toEqual([
            ['nexus:7', 'keep', false, 'off'],
            ['nexus:8', 'keep', true, 'on'],
            ['nexus:9', 'update', false, 'off'],
            // Installed, then left switched off.
            ['nexus:10', 'install', false, 'off'],
        ]);
    });

    it('for a collection saved in the app, the installed file stands for the listed one and a missing mod it switches off is left alone', () => {
        const local = { key: 'local:mine', nexus: null, name: 'Mine', version: '', enabled: false } as unknown as ModRecord;
        const items = buildPlanItems(
            [
                { modId: 7, fileId: 1 },
                { modId: 8, fileId: null },
                { modId: 9, fileId: 90, enabled: false },
                { modId: 10, fileId: null },
                { modId: 11, fileId: 110 },
            ],
            [record('nexus:7', 7, 2), record('nexus:8', 8, 80), local, record('local:other', 0, 0)],
            blocked,
            undefined,
            {
                follow: true,
                local: [
                    { modKey: 'local:mine', enabled: true },
                    { modKey: 'local:gone', name: 'Gone', enabled: true },
                    { modKey: 'local:gone-off', enabled: false },
                ],
            },
        );
        expect(items.map((i) => [i.modKey, i.nexus?.fileId ?? null, i.action, i.switch])).toEqual([
            ['nexus:7', 2, 'keep', null],
            ['nexus:8', 80, 'keep', null],
            // Its file was never recorded and it is not installed: nothing to install it from.
            ['nexus:10', null, 'missing', null],
            ['nexus:11', 110, 'install', null],
            ['local:mine', null, 'keep', 'on'],
            ['local:gone', null, 'missing', null],
            ['local:other', 0, 'unlisted', 'off'],
        ]);
    });
});
