import { describe, expect, it } from 'vitest';
import type { CachedArchive, InstalledMod, ModListPlanItem, ModUpdate, VerifyReport } from '@shared/types';
import { summarizePlan } from '@/components/mods/plan';
import { groupFiles, htmlToText, nexusFileUrl, nexusModUrl, parseModReference, primaryFile } from '@/components/mods/nexus';
import { INSTALL_TARGETS, revealTargetFor, targetDescription, targetLabel, targetPathHint } from '@/components/mods/targets';
import { archiveRows, archiveTotals, isArchiveName } from '@/components/mods/archive-tree';
import { translate } from '@/i18n';
import { countInstalled, filterInstalled, issuesByKey, matchUpdates } from './installed-logic';
import type { InstalledContext } from './installed-logic';
import { cacheSummary } from './cache-logic';

const mod = (over: Partial<InstalledMod> & { key: string }): InstalledMod => ({
    source: 'nexus',
    name: over.key,
    version: '1.0',
    enabled: true,
    target: 'pakMods',
    nexus: null,
    archiveName: `${over.key}.zip`,
    archiveAvailable: true,
    installedAt: '2025-01-01T00:00:00.000Z',
    fileCount: 1,
    files: [],
    pictureUrl: null,
    summary: null,
    ...over,
});

const update = (over: Partial<ModUpdate> & { modKey: string; modId: number }): ModUpdate => ({
    name: 'x',
    installedVersion: '1.0',
    installedFileId: 10,
    latestVersion: '2.0',
    latestFileId: 11,
    latestFileName: 'Main',
    ...over,
});

const emptyCtx: InstalledContext = { updates: new Map(), issues: new Map(), missingLoaders: new Set() };

describe('installed filter / sort', () => {
    const mods = [
        mod({ key: 'nexus:1', name: 'beta', nexus: { modId: 1, fileId: 10 }, installedAt: '2025-01-03T00:00:00.000Z' }),
        mod({ key: 'nexus:2', name: 'Alpha', enabled: false, target: 'ue4ssMods', nexus: { modId: 2, fileId: 20 }, installedAt: '2025-01-01T00:00:00.000Z' }),
        mod({ key: 'local:c', source: 'local', name: 'gamma 10', archiveAvailable: false, installedAt: '2025-01-02T00:00:00.000Z' }),
        mod({ key: 'local:d', source: 'local', name: 'gamma 9', target: 'binaries' }),
    ];

    it('sorts by name naturally and case-insensitively', () => {
        expect(filterInstalled(mods, { search: '', filter: 'all', sort: 'name' }, emptyCtx).map((m) => m.name)).toEqual(['Alpha', 'beta', 'gamma 9', 'gamma 10']);
    });

    it('sorts by recent, status and location', () => {
        expect(filterInstalled(mods, { search: '', filter: 'all', sort: 'recent' }, emptyCtx)[0]?.name).toBe('beta');
        expect(filterInstalled(mods, { search: '', filter: 'all', sort: 'status' }, emptyCtx).at(-1)?.name).toBe('Alpha');
        expect(filterInstalled(mods, { search: '', filter: 'all', sort: 'location' }, emptyCtx)[0]?.target).toBe('binaries');
    });

    it('searches name and Nexus id, and filters by state', () => {
        expect(filterInstalled(mods, { search: 'GAMMA', filter: 'all', sort: 'name' }, emptyCtx)).toHaveLength(2);
        expect(filterInstalled(mods, { search: '#2', filter: 'all', sort: 'name' }, emptyCtx).map((m) => m.key)).toEqual(['nexus:2']);
        expect(filterInstalled(mods, { search: '', filter: 'disabled', sort: 'name' }, emptyCtx).map((m) => m.key)).toEqual(['nexus:2']);
        expect(filterInstalled(mods, { search: '', filter: 'enabled', sort: 'name' }, emptyCtx)).toHaveLength(3);
    });

    it('treats missing archives, verify issues and missing loader as problems', () => {
        expect(filterInstalled(mods, { search: '', filter: 'problems', sort: 'name' }, emptyCtx).map((m) => m.key)).toEqual(['local:c']);
        const issues = issuesByKey([{ modKey: 'nexus:1', name: 'beta', ok: false, missing: ['a'], modified: [] } satisfies VerifyReport, { modKey: 'local:d', name: 'd', ok: true, missing: [], modified: [] }]);
        const ctx: InstalledContext = { updates: new Map(), issues, missingLoaders: new Set(['ue4ss']) };
        expect(filterInstalled(mods, { search: '', filter: 'problems', sort: 'name' }, ctx).map((m) => m.key)).toEqual(['nexus:2', 'nexus:1', 'local:c']);
        expect(countInstalled(mods, ctx)).toEqual({ all: 4, enabled: 3, disabled: 1, updates: 0, problems: 3 });
    });

    it('does not mutate the input', () => {
        const copy = [...mods];
        filterInstalled(mods, { search: '', filter: 'all', sort: 'recent' }, emptyCtx);
        expect(mods).toEqual(copy);
    });
});

describe('matchUpdates', () => {
    const mods = [mod({ key: 'nexus:1', nexus: { modId: 1, fileId: 10 } }), mod({ key: 'nexus:2', nexus: { modId: 2, fileId: 21 } }), mod({ key: 'local:x', source: 'local' })];

    it('keeps updates that still match the installed file', () => {
        const result = matchUpdates(mods, [update({ modKey: 'nexus:1', modId: 1 })]);
        expect([...result.keys()]).toEqual(['nexus:1']);
    });

    it('drops stale, mismatched, unknown and no-op updates', () => {
        const result = matchUpdates(mods, [
            update({ modKey: 'nexus:2', modId: 2, installedFileId: 20, latestFileId: 21 }), // already updated
            update({ modKey: 'nexus:1', modId: 99 }), // wrong mod id
            update({ modKey: 'nexus:404', modId: 404 }), // not installed
            update({ modKey: 'nexus:1', modId: 1, installedFileId: 10, latestFileId: 10 }), // same file
            update({ modKey: 'local:x', modId: 5 }),
        ]);
        expect(result.size).toBe(0);
        expect(matchUpdates(mods, undefined).size).toBe(0);
    });
});

describe('summarizePlan', () => {
    const item = (over: Partial<ModListPlanItem> & { modId: number; action: ModListPlanItem['action'] }): ModListPlanItem => ({
        fileId: over.modId * 10,
        name: `Mod ${over.modId}`,
        version: '1.0',
        blocked: null,
        ...over,
    });
    const items = [
        item({ modId: 1, action: 'install', name: 'b' }),
        item({ modId: 2, action: 'install', name: 'a' }),
        item({ modId: 3, action: 'update' }),
        item({ modId: 4, action: 'keep' }),
        item({ modId: 5, action: 'keep' }),
        item({ modId: 6, action: 'remove' }),
        item({ modId: 7, action: 'install', blocked: 'Needs Premium' }),
        item({ modId: 8, action: 'update', blocked: 'File deleted' }),
    ];

    it('groups items and sorts by name', () => {
        const s = summarizePlan({ items, canApply: false }, false);
        expect(s.install.map((i) => i.name)).toEqual(['a', 'b']);
        expect(s.update.map((i) => i.modId)).toEqual([3]);
        expect(s.keep).toHaveLength(2);
        expect(s.remove.map((i) => i.modId)).toEqual([6]);
        expect(s.blocked.map((i) => i.modId)).toEqual([7, 8]);
    });

    it('counts removals only when asked, and re-enables disabled kept mods', () => {
        const installed = [mod({ key: 'nexus:4', enabled: false, nexus: { modId: 4, fileId: 40 } }), mod({ key: 'nexus:5', nexus: { modId: 5, fileId: 50 } })];
        expect(summarizePlan({ items, canApply: false }, false).changes).toBe(3);
        expect(summarizePlan({ items, canApply: false }, true).changes).toBe(4);
        const withInstalled = summarizePlan({ items, canApply: false }, false, installed);
        expect(withInstalled.reenable.map((i) => i.modId)).toEqual([4]);
        expect(withInstalled.changes).toBe(4);
    });

    it('decides whether the plan can be applied fully or partially', () => {
        const blocked = summarizePlan({ items, canApply: false }, false);
        expect(blocked.canApplyAll).toBe(false);
        expect(blocked.canApplyPartial).toBe(true);
        const clean = summarizePlan({ items: items.filter((i) => !i.blocked), canApply: true }, false);
        expect(clean.canApplyAll).toBe(true);
        expect(clean.canApplyPartial).toBe(false);
        const nothing = summarizePlan({ items: [item({ modId: 4, action: 'keep' })], canApply: true }, true);
        expect(nothing.changes).toBe(0);
        expect(nothing.canApplyAll).toBe(false);
    });
});

describe('install targets', () => {
    it('has a label and description for every target', () => {
        for (const target of INSTALL_TARGETS) {
            expect(targetLabel((k, v) => translate('en', k, v), target)).not.toMatch(/^mods\./);
            expect(targetDescription((k, v) => translate('en', k, v), target)).not.toMatch(/^mods\./);
        }
        expect(new Set(INSTALL_TARGETS).size).toBe(13);
    });

    it('gives path hints and reveal targets', () => {
        expect(targetPathHint('pakMods')).toBe('…/Content/Paks/~mods');
        expect(targetPathHint('gameRoot')).toBe('');
        expect(revealTargetFor('g', 'pakMods')).toEqual({ kind: 'pakMods', gameId: 'g' });
        expect(revealTargetFor('g', 'ue4ssMods')).toEqual({ kind: 'ue4ss', gameId: 'g' });
        expect(revealTargetFor('g', 'content')).toEqual({ kind: 'game', gameId: 'g' });
        expect(targetPathHint('dnaMods')).toBe('…/DNA/Mods');
        expect(targetPathHint('dnaPatches')).toBe('…/DNA/Patches');
        expect(targetLabel((k, v) => translate('en', k, v), 'dnaMods')).toBe('DNA mods (DNA\\Mods)');
    });
});

describe('nexus helpers', () => {
    it('builds mod and file urls only from safe parts', () => {
        expect(nexusModUrl('palworld', 12)).toBe('https://www.nexusmods.com/palworld/mods/12');
        expect(nexusFileUrl('palworld', 12, 34)).toBe('https://www.nexusmods.com/palworld/mods/12?tab=files&file_id=34&nmm=1');
        expect(nexusModUrl('../evil', 1)).toBeNull();
        expect(nexusFileUrl('palworld', 1, 0)).toBeNull();
    });

    it('recognises mod ids and links in search text', () => {
        expect(parseModReference('1313')).toBe(1313);
        expect(parseModReference(' #77 ')).toBe(77);
        expect(parseModReference('https://www.nexusmods.com/palworld/mods/1678?tab=files', 'palworld')).toBe(1678);
        expect(parseModReference('nexusmods.com/palworld/mods/5')).toBe(5);
        expect(parseModReference('https://www.nexusmods.com/skyrim/mods/5', 'palworld')).toBeNull();
        expect(parseModReference('better storage')).toBeNull();
        expect(parseModReference('0')).toBeNull();
    });

    it('groups files by category, primary first', () => {
        const f = (fileId: number, category: 'main' | 'old' | 'optional', isPrimary = false, uploadedAt = '2025-01-01') => ({
            fileId, name: `f${fileId}`, fileName: '', version: '1', category, isPrimary, sizeBytes: 1, uploadedAt, description: '', changelogHtml: null,
        });
        const groups = groupFiles([f(1, 'old'), f(2, 'main', false, '2025-02-01'), f(3, 'main', true), f(4, 'optional')]);
        expect(groups.map((g) => g.category)).toEqual(['main', 'optional', 'old']);
        expect(groups[0]?.files.map((x) => x.fileId)).toEqual([3, 2]);
        expect(primaryFile([f(2, 'main'), f(3, 'main', true)])?.fileId).toBe(3);
        expect(primaryFile([f(1, 'old')])).toBeNull();
    });

    it('turns changelog html into inert text', () => {
        expect(htmlToText('<ul><li>Fixed &amp; improved</li><li>New <b>thing</b></li></ul>')).toBe('• Fixed & improved\n• New thing');
        expect(htmlToText('<script>alert(1)</script>ok<img src=x onerror=alert(1)>')).toBe('ok');
        expect(htmlToText('a<br>b&#39;s &#x41;')).toBe("a\nb's A");
        expect(htmlToText(null)).toBe('');
    });
});

describe('archive tree', () => {
    it('builds sorted rows with implied folders and skip reasons', () => {
        const rows = archiveRows(
            [
                { path: 'Mod/Scripts/main.lua', isDirectory: false, sizeBytes: 10 },
                { path: 'readme.url', isDirectory: false, sizeBytes: 1 },
                { path: 'Mod/', isDirectory: true, sizeBytes: 0 },
                { path: 'Mod/enabled.txt', isDirectory: false, sizeBytes: 0 },
            ],
            [{ path: 'readme.url', reason: 'Unsupported' }],
        );
        expect(rows.map((r) => `${'  '.repeat(r.depth)}${r.name}`)).toEqual(['Mod', '  Scripts', '    main.lua', '  enabled.txt', 'readme.url']);
        expect(rows.find((r) => r.name === 'readme.url')?.skipped).toBe('Unsupported');
        expect(rows.find((r) => r.name === 'Scripts')?.isDirectory).toBe(true);
        expect(archiveTotals([{ path: 'a/', isDirectory: true, sizeBytes: 0 }, { path: 'a/b', isDirectory: false, sizeBytes: 5 }])).toEqual({ files: 1, bytes: 5 });
    });

    it('accepts only supported archive names', () => {
        expect(isArchiveName('Mod.ZIP')).toBe(true);
        expect(isArchiveName('x.7z')).toBe(true);
        expect(isArchiveName('x.rar')).toBe(true);
        expect(isArchiveName('x.exe')).toBe(false);
        expect(isArchiveName('zip')).toBe(false);
    });
});

describe('cache summary', () => {
    it('puts unused archives first and totals sizes', () => {
        const a = (id: string, sizeBytes: number, inUseBy: string[]): CachedArchive => ({ id, fileName: id, sizeBytes, gameKey: null, modId: null, fileId: null, inUseBy, modifiedAt: '' });
        const s = cacheSummary([a('used-big', 100, ['nexus:1']), a('unused-small', 5, []), a('unused-big', 50, [])]);
        expect(s.archives.map((x) => x.id)).toEqual(['unused-big', 'unused-small', 'used-big']);
        expect(s.totalBytes).toBe(155);
        expect(s.unusedBytes).toBe(55);
    });
});
