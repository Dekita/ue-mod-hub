/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/mods/mods-logic.test.ts
* 
* Tests for the pure filtering, sorting and matching logic behind the installed mods view.
* 
*/
import { describe, expect, it } from 'vitest';
import type { CachedArchive, CollectionPlanItem, InstalledMod, ModUpdate, VerifyReport } from '@shared/types';
import { isRemovable, summarizePlan } from '@/components/mods/plan';
import { groupFiles, htmlToText, listedFiles, nexusFileUrl, nexusModUrl, parseModReference, primaryFile } from '@/components/mods/nexus';
import { INSTALL_TARGETS, revealTargetFor, targetDescription, targetLabel, targetPathHint } from '@/components/mods/targets';
import { archiveRows, archiveTotals, isArchiveName } from '@/components/mods/archive-tree';
import { translate } from '@/i18n';
import { countInstalled, filterInstalled, hasProblem, installedBeforeUpdate, issuesByKey, matchUpdates, modProblem } from './installed-logic';
import type { InstalledContext } from './installed-logic';
import { cacheGroups, cacheSummary } from './cache-logic';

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
    gameBuild: null,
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

    it('names one problem per mod, in order of importance, matching the Problems filter', () => {
        const report = (missing: string[], modified: string[]): VerifyReport => ({ modKey: 'm', name: 'm', ok: false, missing, modified });
        const loaders = new Set(['ue4ss'] as const);
        const m = mod({ key: 'm', target: 'ue4ssMods', archiveAvailable: false });
        expect(modProblem(m, report(['a'], ['b']), loaders)).toEqual({ kind: 'filesMissing', count: 1 });
        expect(modProblem(m, report([], ['b', 'c']), loaders)).toEqual({ kind: 'filesModified', count: 2 });
        expect(modProblem(m, undefined, loaders)).toEqual({ kind: 'archiveMissing' });
        // Enabled or not, a missing archive is a problem: it cannot be repaired or switched back on.
        expect(modProblem({ ...m, enabled: false }, undefined, loaders)).toEqual({ kind: 'archiveMissing' });
        expect(modProblem({ ...m, archiveAvailable: true }, undefined, loaders)).toEqual({ kind: 'needsLoader', loader: 'ue4ss' });
        expect(modProblem({ ...m, archiveAvailable: true }, undefined, new Set())).toBeNull();
        for (const candidate of mods) {
            const ctx: InstalledContext = { updates: new Map(), issues: new Map(), missingLoaders: loaders };
            expect(hasProblem(candidate, ctx)).toBe(modProblem(candidate, undefined, loaders) !== null);
        }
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
    const item = (over: Partial<CollectionPlanItem> & { modId: number; action: CollectionPlanItem['action'] }): CollectionPlanItem => {
        const { modId, ...rest } = over;
        return { nexus: { modId, fileId: modId * 10 }, modKey: `nexus:${modId}`, name: `Mod ${modId}`, version: '1.0', enabled: over.action !== 'unlisted', switch: null, blocked: null, ...rest };
    };
    const ids = (list: CollectionPlanItem[]) => list.map((i) => i.nexus?.modId);
    const items = [
        item({ modId: 1, action: 'install', name: 'b' }),
        item({ modId: 2, action: 'install', name: 'a' }),
        item({ modId: 3, action: 'update' }),
        item({ modId: 4, action: 'keep' }),
        item({ modId: 5, action: 'keep', switch: 'on' }),
        item({ modId: 6, action: 'unlisted', switch: 'off' }),
        item({ modId: 7, action: 'install', blocked: 'Needs Premium' }),
        item({ modId: 8, action: 'update', blocked: 'File deleted' }),
        item({ modId: 9, action: 'keep', enabled: false, switch: 'off' }),
        item({ modId: 10, action: 'unlisted' }),
        { ...item({ modId: 11, action: 'unlisted', switch: 'off' }), nexus: null, modKey: 'local:mine' },
        { ...item({ modId: 12, action: 'missing' }), nexus: null, modKey: 'local:gone' },
    ];

    it('groups items and sorts by name', () => {
        const s = summarizePlan({ items, canApply: false }, false);
        expect(s.install.map((i) => i.name)).toEqual(['a', 'b']);
        expect(ids(s.update)).toEqual([3]);
        expect(ids(s.keep)).toEqual([4]);
        expect(ids(s.switchOn)).toEqual([5]);
        expect(ids(s.switchOff)).toEqual([9]);
        expect(s.unlisted.map((i) => i.modKey)).toEqual(['nexus:10', 'local:mine', 'nexus:6']);
        expect(s.missing.map((i) => i.modKey)).toEqual(['local:gone']);
        expect(ids(s.blocked)).toEqual([7, 8]);
    });

    it('counts every switch, and an unlisted mod that is already off only when it is removed', () => {
        // 2 installs, 1 update, 1 on, 1 off, and the two unlisted mods that are on.
        expect(summarizePlan({ items, canApply: false }, false).changes).toBe(7);
        // Ticked: the unlisted Nexus mod that was already off is removed too. The local one is never removed.
        expect(summarizePlan({ items, canApply: false }, true).changes).toBe(8);
        expect(items.filter(isRemovable).map((i) => i.modKey)).toEqual(['nexus:6', 'nexus:10']);
    });

    it('leaves out the loaders that are installed as the collection has them, and counts the ones it installs', () => {
        const loaders = [
            { kind: 'ue4ss' as const, version: 'v3', installedVersion: null, state: 'install' as const },
            { kind: 'dna' as const, version: '1.0', installedVersion: '1.0', state: 'same' as const },
        ];
        const s = summarizePlan({ items: [item({ modId: 4, action: 'keep' })], canApply: true, loaders }, false);
        expect(s.loaders.map((l) => l.kind)).toEqual(['ue4ss']);
        expect(s.loaderInstalls).toHaveLength(1);
        expect(s.changes).toBe(1);
        expect(s.canApplyAll).toBe(true);
        const told = summarizePlan({ items: [], canApply: true, loaders: [{ kind: 'ue4ss', version: 'v3', installedVersion: 'v2', state: 'different' }] }, false);
        expect(told.loaders).toHaveLength(1);
        expect(told.changes).toBe(0);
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

    it('lists archived files only when the user has that file', () => {
        const f = (fileId: number, category: 'main' | 'archived') => ({
            fileId, name: `f${fileId}`, fileName: '', version: '1', category, isPrimary: false, sizeBytes: 1, uploadedAt: null, description: '', changelogHtml: null,
        });
        const all = [f(1, 'main'), f(2, 'archived'), f(3, 'archived')];
        expect(listedFiles(all, () => false).map((x) => x.fileId)).toEqual([1]);
        expect(listedFiles(all, (id) => id === 3).map((x) => x.fileId)).toEqual([1, 3]);
    });

    it('turns changelog html into inert text', () => {
        expect(htmlToText('<ul><li>Fixed &amp; improved</li><li>New <b>thing</b></li></ul>')).toBe('• Fixed & improved\n• New thing');
        expect(htmlToText('<script>alert(1)</script>ok<img src=x onerror=alert(1)>')).toBe('ok');
        expect(htmlToText('a<br>b&#39;s &#x41;')).toBe("a\nb's A");
        expect(htmlToText(null)).toBe('');
        // File descriptions as Nexus sends them.
        expect(htmlToText('( High Performance )<br />Added Tweaks &amp; Toggle')).toBe('( High Performance )\nAdded Tweaks & Toggle');
        expect(htmlToText('See pinned comment for changelog &lt;3')).toBe('See pinned comment for changelog <3');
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
        const a = (id: string, sizeBytes: number, inUseBy: string[]): CachedArchive => ({ id, fileName: id, sizeBytes, gameKey: null, modId: null, fileId: null, kind: 'mod', loader: null, version: null, inUseBy, modifiedAt: '' });
        const s = cacheSummary([a('used-big', 100, ['nexus:1']), a('unused-small', 5, []), a('unused-big', 50, [])]);
        expect(s.archives.map((x) => x.id)).toEqual(['unused-big', 'unused-small', 'used-big']);
        expect(s.totalBytes).toBe(155);
        expect(s.unusedBytes).toBe(55);
    });
});

describe('cache groups', () => {
    const a = (id: string, gameKey: string | null, kind: 'mod' | 'loader' = 'mod'): CachedArchive => ({ id, fileName: id, sizeBytes: 1, gameKey, modId: null, fileId: null, kind, loader: kind === 'loader' ? 'ue4ss' : null, version: null, inUseBy: ['x'], modifiedAt: '' });
    it('puts the current game first, then the others by name, then archives without a game; mods before loaders', () => {
        const names: Record<string, string> = { palworld: 'Palworld', 'stellar-blade': 'Stellar Blade', hogwarts: 'Hogwarts Legacy' };
        const groups = cacheGroups([a('l1', 'stellar-blade', 'loader'), a('m1', 'stellar-blade'), a('p', 'palworld'), a('h', 'hogwarts'), a('o', null)], 'stellar-blade', (k) => names[k] ?? k);
        expect(groups.map((g) => [g.gameKey, g.archives.map((x) => x.id)])).toEqual([
            ['stellar-blade', ['m1', 'l1']],
            ['hogwarts', ['h']],
            ['palworld', ['p']],
            [null, ['o']],
        ]);
    });
});

describe('installedBeforeUpdate', () => {
    it('lists enabled mods installed on another build, only when both builds are known', () => {
        const mods = [
            mod({ key: 'a', gameBuild: '1' }),
            mod({ key: 'b', gameBuild: '2' }),
            mod({ key: 'c', gameBuild: null }),
            mod({ key: 'd', gameBuild: '1', enabled: false }),
        ];
        expect(installedBeforeUpdate(mods, '2').map((m) => m.key)).toEqual(['a']);
        expect(installedBeforeUpdate(mods, null)).toEqual([]);
        expect(installedBeforeUpdate(mods, undefined)).toEqual([]);
    });
});
