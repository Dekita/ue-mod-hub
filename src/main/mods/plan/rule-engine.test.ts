/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/plan/rule-engine.test.ts
* 
* Tests for the install rule engine, including glob matching, rule ids and merging game rules.
* 
*/
import { describe, expect, it } from 'vitest';
import { placementGroups } from '@shared/placement-groups';
import type { ArchiveEntry, GameInstallRules } from '@shared/types';
import { gameConfigSchema, describeIssues, toInstallRules } from '../../games/catalog/schema';
import { isPlainSubPath, matchesGlob, mergeRules } from './rule-engine';
import { planInstall } from './planner';
import { layoutFromPaths } from './layout';
import { UE_PROFILE } from './ue-profile';
import { gamePaths } from '../testing/game-paths';

const layout = layoutFromPaths(gamePaths(), 'Pal');
const dnaLayout = layoutFromPaths(gamePaths(), 'Pal', { dnaSupported: true });
const files = (...paths: string[]): ArchiveEntry[] => paths.map((path) => ({ path, isDirectory: false, sizeBytes: 1 }));
const plan = (entries: ArchiveEntry[], game?: GameInstallRules, options: { marker?: boolean; dna?: boolean } = {}) =>
    planInstall({
        entries,
        layout: options.dna ? dnaLayout : layout,
        target: 'auto',
        modName: 'My Mod',
        hints: { logicModMarker: options.marker ?? false },
        rules: mergeRules(UE_PROFILE, game),
    });

/** A framework that hosts its own mods in a folder of its UE4SS mod (PalSchema-style). */
const SCHEMA_GAME: GameInstallRules = {
    units: [{ id: 'game:schema-mod', markerFolder: ['blueprints', 'raw'], to: 'ue4ssMods', sub: 'PalSchema/mods', needs: 'palschema' }],
    frameworks: { palschema: { name: 'PalSchema', nexusModId: 1659, providedBy: [{ in: 'ue4ssMods', path: 'PalSchema/dlls/main.dll' }] } },
};

describe('globs', () => {
    it('matches ** across folders, * inside a name and ? as one character, ignoring case', () => {
        expect(matchesGlob('**/*.bak', 'a.bak')).toBe(true);
        expect(matchesGlob('**/*.bak', 'x/y/A.BAK')).toBe(true);
        expect(matchesGlob('*.bak', 'x/a.bak')).toBe(false);
        expect(matchesGlob('docs/**', 'docs/a/b.txt')).toBe(true);
        expect(matchesGlob('file?.txt', 'file1.txt')).toBe(true);
        expect(matchesGlob('file?.txt', 'file/.txt')).toBe(false);
        expect(matchesGlob('a.b(c)', 'a.b(c)')).toBe(true);
        expect(matchesGlob('a.b', 'axb')).toBe(false);
        expect(matchesGlob('**', 'a/b/c')).toBe(true);
        expect(matchesGlob('**/x', 'x')).toBe(true);
        expect(matchesGlob('**/x', 'ax')).toBe(false);
        expect(matchesGlob('a/**/b', 'a/b')).toBe(true);
        expect(matchesGlob('a/**/b', 'a/c/d/b')).toBe(true);
        expect(matchesGlob('a*', 'a')).toBe(true);
        expect(matchesGlob('a?', 'a')).toBe(false);
        expect(matchesGlob('', '')).toBe(true);
    });

    it('stays quick on a glob written to be slow', () => {
        const started = performance.now();
        expect(matchesGlob(`${'**a'.repeat(60)}#`, 'a'.repeat(4000))).toBe(false);
        expect(matchesGlob(`${'**/'.repeat(60)}#`, 'a/'.repeat(2000))).toBe(false);
        expect(performance.now() - started).toBeLessThan(500);
    });

    it('accepts only plain sub-folders', () => {
        expect(isPlainSubPath('PalSchema/mods')).toBe(true);
        for (const bad of ['', '../x', 'a/../b', '/abs', 'a/', 'C:/x', 'a\\b', 'a/b.']) expect(isPlainSubPath(bad)).toBe(false);
    });
});

describe('rule ids and needs', () => {
    it('tags every file with the rule that placed it', () => {
        const result = plan(files('Wrapper/Cool_P.pak', 'Wrapper/Cool_P.utoc', 'Wrapper/intro.bk2', 'Wrapper/Splash.bmp'));
        expect(result.files.map((f) => [f.dest, f.rule])).toEqual([
            ['Pal/Content/Paks/~mods/Cool_P.pak', 'builtin:pak'],
            ['Pal/Content/Paks/~mods/Cool_P.utoc', 'builtin:pak'],
            ['Pal/Content/Movies/intro.bk2', 'builtin:movie'],
            ['Pal/Content/Splash/Splash.bmp', 'builtin:splash'],
        ]);
        expect(plan(files('Content/Movies/intro.bk2')).files[0]?.rule).toBe('root:content');
        expect(plan(files('Cool_P.pak'), undefined, { marker: true }).files[0]?.rule).toBe('builtin:pak-logic');
        expect(plan(files('Pal/Content/Paks/x.pak')).files[0]?.rule).toBe('root:project');
        expect(plan(files('Scripts/main.lua')).files[0]?.rule).toBe('builtin:ue4ss-mod');
    });

    it('says a mod needs UE4SS or DNA from the folder its files land in', () => {
        expect(plan(files('Cool_P.pak')).needs).toEqual([]);
        expect(plan(files('Cool_P.pak'), undefined, { marker: true }).needs).toEqual(['ue4ss']);
        expect(plan(files('Scripts/main.lua')).needs).toEqual(['ue4ss']);
        // Through the project folder: the file still lands in UE4SS's Mods folder.
        expect(plan(files('Pal/Binaries/Win64/Mods/X/Scripts/main.lua')).needs).toEqual(['ue4ss']);
        expect(plan(files('MyPlugin/manifest.json', 'MyPlugin/MyPlugin.dll'), undefined, { dna: true }).needs).toEqual(['dna']);
    });

    it("lets a game change what a target needs", () => {
        expect(plan(files('Cool_P.pak'), { targetNeeds: { logicMods: null } }, { marker: true }).needs).toEqual([]);
        expect(plan(files('Cool_P.pak'), { targetNeeds: { logicMods: 'dna' } }, { marker: true }).needs).toEqual(['dna']);
    });
});

describe('game rules', () => {
    it('installs a marked folder as one mod under the rule target and sub-folder', () => {
        const result = plan(files('CoolSchema/blueprints/pal.json', 'CoolSchema/raw/items.json', 'CoolSchema/readme.txt'), SCHEMA_GAME);
        expect(result.files.map((f) => f.dest)).toEqual([
            'Pal/Binaries/Win64/Mods/PalSchema/mods/CoolSchema/blueprints/pal.json',
            'Pal/Binaries/Win64/Mods/PalSchema/mods/CoolSchema/raw/items.json',
            'Pal/Binaries/Win64/Mods/PalSchema/mods/CoolSchema/readme.txt',
        ]);
        expect(result.target).toBe('ue4ssMods');
        expect(new Set(result.files.map((f) => f.rule))).toEqual(new Set(['game:schema-mod']));
        expect(result.needs).toEqual(['palschema', 'ue4ss']);
    });

    it('names a marked folder at the top of the archive after the mod, and handles several folders', () => {
        expect(plan(files('blueprints/pal.json'), SCHEMA_GAME).files[0]?.dest).toBe('Pal/Binaries/Win64/Mods/PalSchema/mods/My Mod/blueprints/pal.json');
        const two = plan(files('A/raw/a.json', 'B/blueprints/b.json', 'Extra_P.pak'), SCHEMA_GAME);
        expect(two.files.map((f) => f.dest)).toEqual([
            'Pal/Binaries/Win64/Mods/PalSchema/mods/A/raw/a.json',
            'Pal/Binaries/Win64/Mods/PalSchema/mods/B/blueprints/b.json',
            'Pal/Content/Paks/~mods/Extra_P.pak',
        ]);
    });

    it('does not let a unit at the top of the archive claim files inside known game folders or loose paks', () => {
        const result = plan(files('raw/items.json', 'Content/Paks/x.pak', 'Extra_P.pak', 'notes/a.json'), SCHEMA_GAME);
        expect(result.files.map((f) => f.dest).sort()).toEqual([
            'Pal/Binaries/Win64/Mods/PalSchema/mods/My Mod/notes/a.json',
            'Pal/Binaries/Win64/Mods/PalSchema/mods/My Mod/raw/items.json',
            'Pal/Content/Paks/x.pak',
            'Pal/Content/Paks/~mods/Extra_P.pak',
        ]);
    });

    it('leaves folders inside known game folders alone', () => {
        const result = plan(files('Pal/Binaries/Win64/Mods/PalSchema/mods/X/raw/a.json'), SCHEMA_GAME);
        expect(result.files[0]).toMatchObject({ dest: 'Pal/Binaries/Win64/Mods/PalSchema/mods/X/raw/a.json', rule: 'root:project' });
    });

    it('checks the unit conditions', () => {
        const game: GameInstallRules = { units: [{ id: 'game:json-only', marker: ['mod.json'], onlyExt: ['json'], to: 'content', sub: 'JsonMods' }] };
        expect(plan(files('M/mod.json', 'M/data.json', 'M/readme.md'), game).files.map((f) => f.dest)).toEqual([
            'Pal/Content/JsonMods/M/mod.json',
            'Pal/Content/JsonMods/M/data.json',
            'Pal/Content/JsonMods/M/readme.md',
        ]);
        expect(plan(files('M/mod.json', 'M/code.dll'), game).files.every((f) => f.rule !== 'game:json-only')).toBe(true);
    });

    it('applies game file rules before the built-in ones, with sub-folders and flattening', () => {
        const game: GameInstallRules = {
            files: [
                { id: 'game:dlls', ext: ['dll'], to: 'binaries', flatten: true },
                { id: 'game:priority-paks', match: '**/zz_*', ext: ['pak'], to: 'pakMods', sub: 'zz' },
            ],
        };
        const result = plan(files('Mod/bin/x64/proxy.dll', 'Mod/zz_First.pak', 'Mod/Other.pak'), game);
        expect(result.files.map((f) => [f.dest, f.rule])).toEqual([
            ['Pal/Binaries/proxy.dll', 'game:dlls'],
            ['Pal/Content/Paks/~mods/zz/zz_First.pak', 'game:priority-paks'],
            ['Pal/Content/Paks/~mods/Other.pak', 'builtin:pak'],
        ]);
    });

    it('adds junk patterns and root folders', () => {
        const result = plan(files('ModsContent/a.pak', 'ModsContent/a.pak.bak'), { junk: ['**/*.bak'], roots: { ModsContent: 'pakMods' } });
        expect(result.files.map((f) => [f.dest, f.rule])).toEqual([['Pal/Content/Paks/~mods/a.pak', 'root:modscontent']]);
        expect(result.skipped).toEqual([{ path: 'ModsContent/a.pak.bak', reason: 'System file' }]);
    });
});

describe('game.json install block', () => {
    const config = (install: unknown) => ({ name: 'Foo', install, variants: { game: { platforms: { steam: { projectRoot: 'Foo', exe: 'Foo' } } } } });
    const problems = (install: unknown): string[] => {
        const parsed = gameConfigSchema.safeParse(config(install));
        return parsed.success ? [] : describeIssues(parsed.error);
    };

    it('turns a valid block into rules with game: ids', () => {
        const parsed = gameConfigSchema.parse(
            config({
                units: [{ markerFolder: ['raw'], to: 'ue4ssMods', sub: 'PalSchema/mods', needs: 'palschema' }],
                files: [{ id: 'dlls', ext: ['.DLL'], to: 'binaries' }],
                frameworks: { palschema: { name: 'PalSchema', providedBy: [{ in: 'ue4ssMods', path: 'PalSchema/dlls/main.dll' }] } },
            }),
        );
        const rules = toInstallRules(parsed)!;
        expect(rules.units?.[0]?.id).toBe('game:units-1');
        expect(rules.files?.[0]).toEqual({ id: 'game:dlls', ext: ['dll'], to: 'binaries' });
        expect(rules.frameworks?.['palschema']?.name).toBe('PalSchema');
    });

    it('reports mistakes by field', () => {
        expect(problems({ files: [{ ext: ['pak'], to: 'nowhere' }] })[0]).toMatch(/^install\.files\.0\.to:/);
        expect(problems({ files: [{ to: 'pakMods' }] })).toEqual(['install.files.0.match: needs a "match" pattern or an "ext" list']);
        expect(problems({ units: [{ marker: ['a.json'], to: 'content', sub: '../outside' }] })[0]).toMatch(/^install\.units\.0\.sub:/);
        expect(problems({ files: [{ ext: ['pak'], to: 'pakMods', needs: 'nope' }] })).toEqual([
            'install.files.0.needs: "nope" is not "ue4ss", "dna" or a key of frameworks',
        ]);
        expect(problems({ files: [{ id: 'a', ext: ['pak'], to: 'pakMods' }, { id: 'a', ext: ['ucas'], to: 'pakMods' }] })).toEqual([
            'install.files.1.id: rule id "a" is used twice',
        ]);
        expect(problems({ surprise: true })).toEqual(['install: unknown field "surprise"']);
    });
});

describe('placementGroups', () => {
    it('groups files by rule with their deepest common folder', () => {
        expect(
            placementGroups([
                { dest: 'Pal/Content/Paks/~mods/a/x.pak', rule: 'builtin:pak' },
                { dest: 'Pal/Content/Paks/~mods/b/y.pak', rule: 'builtin:pak' },
                { dest: 'Pal/Binaries/Win64/Mods/M/Scripts/main.lua', rule: 'builtin:ue4ss-mod' },
                { dest: 'top.txt', rule: 'explicit:gameRoot' },
            ]),
        ).toEqual([
            { rule: 'builtin:pak', count: 2, folder: 'Pal/Content/Paks/~mods' },
            { rule: 'builtin:ue4ss-mod', count: 1, folder: 'Pal/Binaries/Win64/Mods/M/Scripts' },
            { rule: 'explicit:gameRoot', count: 1, folder: '' },
        ]);
    });
});
