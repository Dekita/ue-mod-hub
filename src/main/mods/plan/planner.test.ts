/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/plan/planner.test.ts
* 
* Tests for the install planner that decides where each archive file goes in the game folder.
* 
*/
import { describe, expect, it } from 'vitest';
import type { ArchiveEntry, InstallTarget } from '@shared/types';
import { folderNameFor, planInstall, shownTarget } from './planner';
import { layoutFromPaths } from './layout';
import type { InstallLayout } from './layout';
import { gamePaths } from '../testing/game-paths';

const steam = layoutFromPaths(gamePaths(), 'Pal');
const nested = layoutFromPaths(gamePaths({ nestedUe4ss: true }), 'Pal');
const xbox = layoutFromPaths(gamePaths({ xbox: true }), 'Pal');
/** A game with DNA:UE support (Stellar Blade's layout, DNA\ in the project folder). */
const dna = layoutFromPaths(gamePaths(), 'Pal', { dnaSupported: true });

/** Builds entries from file paths (sizes default to 1); folders are added like the archive service does. */
function entries(...files: (string | [string, number])[]): ArchiveEntry[] {
    const result: ArchiveEntry[] = [];
    const dirs = new Set<string>();
    for (const file of files) {
        const [path, size] = typeof file === 'string' ? [file, 1] : file;
        result.push({ path, isDirectory: false, sizeBytes: size });
        const parts = path.split('/');
        for (let i = 1; i < parts.length; i++) dirs.add(`${parts.slice(0, i).join('/')}/`);
    }
    for (const dir of dirs) result.push({ path: dir, isDirectory: true, sizeBytes: 0 });
    return result.sort((a, b) => a.path.localeCompare(b.path));
}

function plan(
    archive: ArchiveEntry[],
    options: { target?: InstallTarget; layout?: InstallLayout; marker?: boolean; name?: string } = {},
): ReturnType<typeof planInstall> {
    return planInstall({
        entries: archive,
        layout: options.layout ?? steam,
        target: options.target ?? 'auto',
        modName: options.name ?? 'My Mod',
        hints: { logicModMarker: options.marker ?? false },
    });
}

const dests = (result: ReturnType<typeof planInstall>): string[] => result.files.map((f) => f.dest);

describe('layoutFromPaths', () => {
    it('derives relative forward-slash folders', () => {
        expect(steam.dirs).toEqual({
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
        });
        expect(steam.dnaRoot).toBe('Pal/DNA');
        expect(steam.dnaSupported).toBe(false);
        expect(steam.platformBinaries).toBe('Pal/Binaries/Win64');
        expect(nested.dirs.ue4ssMods).toBe('Pal/Binaries/Win64/ue4ss/Mods');
        expect(xbox.platformBinaries).toBe('Pal/Binaries/WinGDK');
    });
});

describe('planInstall (auto)', () => {
    it('puts a bare pak into ~mods', () => {
        const result = plan(entries('MyMod_P.pak'));
        expect(result.target).toBe('pakMods');
        expect(dests(result)).toEqual(['Pal/Content/Paks/~mods/MyMod_P.pak']);
    });

    it('strips a wrapper folder around an IoStore pak trio', () => {
        const result = plan(entries('MyMod-12-1-0/MyMod_P.pak', 'MyMod-12-1-0/MyMod_P.ucas', 'MyMod-12-1-0/MyMod_P.utoc'));
        expect(result.target).toBe('pakMods');
        expect(dests(result)).toEqual([
            'Pal/Content/Paks/~mods/MyMod_P.pak',
            'Pal/Content/Paks/~mods/MyMod_P.ucas',
            'Pal/Content/Paks/~mods/MyMod_P.utoc',
        ]);
    });

    it('sends paks with the ModActor marker to LogicMods', () => {
        const result = plan(entries('Wrapper/MyBP.pak'), { marker: true });
        expect(result.target).toBe('logicMods');
        expect(dests(result)).toEqual(['Pal/Content/Paks/LogicMods/MyBP.pak']);
    });

    it('skips loose docs next to a pak instead of dropping them into ~mods', () => {
        const result = plan(entries('readme.txt', 'MyMod_P.pak'));
        expect(dests(result)).toEqual(['Pal/Content/Paks/~mods/MyMod_P.pak']);
        expect(result.skipped).toEqual([{ path: 'readme.txt', reason: 'Documentation file' }]);
    });

    it('installs config files that sit beside a pak, but not ones in pak-less folders', () => {
        const result = plan(entries('MapMod.pak', 'MapMod.modconfig.json', 'MapMod.ImageOverrides/README.txt', 'extras/notes.json'));
        expect(dests(result).sort()).toEqual(['Pal/Content/Paks/~mods/MapMod.modconfig.json', 'Pal/Content/Paks/~mods/MapMod.pak']);
        expect(result.skipped.map((s) => s.path).sort()).toEqual(['MapMod.ImageOverrides/README.txt', 'extras/notes.json']);
    });

    it('does not let a top-level readme stop wrapper stripping', () => {
        const result = plan(entries('README.md', 'MyMod/Content/Paks/~mods/x.pak'));
        expect(dests(result)).toEqual(['Pal/Content/Paks/~mods/x.pak']);
        expect(result.skipped).toEqual([{ path: 'README.md', reason: "Outside the mod's folder" }]);
    });

    it('strips several nested wrappers', () => {
        const result = plan(entries('A/B/C/Content/Paks/~mods/x.pak'));
        expect(result.target).toBe('pakMods');
        expect(dests(result)).toEqual(['Pal/Content/Paks/~mods/x.pak']);
    });

    it('keeps the full path when the archive starts at the project folder', () => {
        const result = plan(entries('Pal/Content/Paks/~mods/x.pak', 'Pal/Binaries/Win64/dwmapi.dll'));
        // The deepest folder each file lands in counts, not the project folder it was packed under.
        expect(result.target).toBe('binaries');
        expect(dests(result)).toEqual(['Pal/Binaries/Win64/dwmapi.dll', 'Pal/Content/Paks/~mods/x.pak']);
    });

    it('says an archive laid out like the game installs at its project folder, while storing the deepest folder', () => {
        const spread = plan(entries('Pal/Content/Paks/~mods/x.pak', 'Pal/Binaries/Win64/dwmapi.dll'));
        expect(shownTarget(spread, {})).toBe('projectRoot');
        // All in one place: that place, as stored.
        const paks = plan(entries('Pal/Content/Paks/~mods/x.pak', 'Pal/Content/Paks/~mods/x.ucas'));
        expect(shownTarget(paks, {})).toBe('pakMods');
        // Not packed under one top folder: the plan's own summary.
        const loose = plan(entries('x.pak', 'dwmapi.dll'));
        expect(shownTarget(loose, {})).toBe(loose.target);
    });

    it('matches known folders case-insensitively', () => {
        expect(dests(plan(entries('pal/content/paks/x.pak')))).toEqual(['Pal/content/paks/x.pak']);
        expect(dests(plan(entries('CONTENT/Paks/x.pak')))).toEqual(['Pal/Content/Paks/x.pak']);
    });

    it.each([
        ['Content/Paks/x.pak', 'paks', 'Pal/Content/Paks/x.pak'],
        ['Content/Movies/Intro.bk2', 'movies', 'Pal/Content/Movies/Intro.bk2'],
        ['Content/Data/x.json', 'content', 'Pal/Content/Data/x.json'],
        ['Pal/Binaries/Win64/Mods/X/Scripts/main.lua', 'ue4ssMods', 'Pal/Binaries/Win64/Mods/X/Scripts/main.lua'],
        ['Binaries/Win64/x.dll', 'binaries', 'Pal/Binaries/Win64/x.dll'],
        ['Win64/dwmapi.dll', 'binaries', 'Pal/Binaries/Win64/dwmapi.dll'],
        ['Paks/x.pak', 'paks', 'Pal/Content/Paks/x.pak'],
        ['~mods/x.pak', 'pakMods', 'Pal/Content/Paks/~mods/x.pak'],
        ['LogicMods/x.pak', 'logicMods', 'Pal/Content/Paks/LogicMods/x.pak'],
        ['Movies/Intro.bk2', 'movies', 'Pal/Content/Movies/Intro.bk2'],
        ['Splash/Splash.bmp', 'splash', 'Pal/Content/Splash/Splash.bmp'],
        ['Mods/MyLua/Scripts/main.lua', 'ue4ssMods', 'Pal/Binaries/Win64/Mods/MyLua/Scripts/main.lua'],
    ])('maps root folder of %s', (file, target, dest) => {
        const result = plan(entries(file));
        expect(result.target).toBe(target);
        expect(dests(result)).toEqual([dest]);
    });

    it('installs Mods/ into the nested ue4ss folder when the game uses it', () => {
        const result = plan(entries('Mods/MyLua/Scripts/main.lua', 'Mods/MyLua/enabled.txt'), { layout: nested });
        expect(dests(result)).toEqual(['Pal/Binaries/Win64/ue4ss/Mods/MyLua/enabled.txt', 'Pal/Binaries/Win64/ue4ss/Mods/MyLua/Scripts/main.lua']);
    });

    it('remaps Win64/Mods content to the nested ue4ss folder', () => {
        const result = plan(entries('Pal/Binaries/Win64/Mods/X/Scripts/main.lua', 'Binaries/Win64/Mods/Y/Scripts/main.lua'), { layout: nested });
        expect(dests(result)).toEqual([
            'Pal/Binaries/Win64/ue4ss/Mods/Y/Scripts/main.lua',
            'Pal/Binaries/Win64/ue4ss/Mods/X/Scripts/main.lua',
        ]);
    });

    it('remaps Win64 to WinGDK on Xbox', () => {
        expect(dests(plan(entries('Binaries/Win64/dwmapi.dll'), { layout: xbox }))).toEqual(['Pal/Binaries/WinGDK/dwmapi.dll']);
        expect(dests(plan(entries('Win64/dwmapi.dll'), { layout: xbox }))).toEqual(['Pal/Binaries/WinGDK/dwmapi.dll']);
        expect(dests(plan(entries('Mods/A/Scripts/main.lua'), { layout: xbox }))).toEqual(['Pal/Binaries/WinGDK/Mods/A/Scripts/main.lua']);
    });

    it('wraps a bare Scripts/ folder into Mods/<mod name>/', () => {
        const result = plan(entries('Scripts/main.lua', 'enabled.txt'), { name: 'Cool Mod!' });
        expect(result.target).toBe('ue4ssMods');
        expect(dests(result)).toEqual(['Pal/Binaries/Win64/Mods/Cool Mod_/enabled.txt', 'Pal/Binaries/Win64/Mods/Cool Mod_/Scripts/main.lua']);
    });

    it('uses the wrapper folder as the UE4SS mod folder', () => {
        const result = plan(entries('MyLua/Scripts/main.lua', 'MyLua/enabled.txt', 'MyLua/config.json'));
        expect(dests(result)).toEqual([
            'Pal/Binaries/Win64/Mods/MyLua/config.json',
            'Pal/Binaries/Win64/Mods/MyLua/enabled.txt',
            'Pal/Binaries/Win64/Mods/MyLua/Scripts/main.lua',
        ]);
    });

    it('treats dlls/ as a UE4SS C++ mod', () => {
        expect(dests(plan(entries('CppMod/dlls/main.dll')))).toEqual(['Pal/Binaries/Win64/Mods/CppMod/dlls/main.dll']);
    });

    it('sends a loose .bk2 to Movies and a splash .bmp to Splash', () => {
        const movie = plan(entries('Wrapper/Intro.bk2'));
        expect(movie.target).toBe('movies');
        expect(dests(movie)).toEqual(['Pal/Content/Movies/Intro.bk2']);
        const splash = plan(entries('SplashScreen.bmp'));
        expect(splash.target).toBe('splash');
        expect(dests(splash)).toEqual(['Pal/Content/Splash/SplashScreen.bmp']);
        expect(plan(entries('picture.bmp')).skipped).toEqual([{ path: 'picture.bmp', reason: 'Not inside a recognised game folder' }]);
    });

    it('keeps sub folders of loose paks', () => {
        expect(dests(plan(entries('ModA/a.pak', 'ModB/b.pak')))).toEqual(['Pal/Content/Paks/~mods/ModA/a.pak', 'Pal/Content/Paks/~mods/ModB/b.pak']);
    });

    it('skips unknown files outside known folders, empty unknown files and system junk', () => {
        const result = plan(
            entries('tool.exe', 'x.pak', '__MACOSX/._x.pak', 'Content/.DS_Store', ['Content/Paks/empty.bin', 0], 'Content/Paks/data.bin'),
        );
        expect(dests(result)).toEqual(['Pal/Content/Paks/data.bin', 'Pal/Content/Paks/~mods/x.pak']);
        expect(result.skipped).toEqual(
            expect.arrayContaining([
                { path: 'tool.exe', reason: 'Not inside a recognised game folder' },
                { path: '__MACOSX/._x.pak', reason: 'System file' },
                { path: 'Content/.DS_Store', reason: 'System file' },
                { path: 'Content/Paks/empty.bin', reason: 'Empty file' },
            ]),
        );
    });

    it('picks the target with the most files for mixed archives', () => {
        const result = plan(entries('Content/Paks/~mods/x.pak', 'Binaries/Win64/Mods/Y/Scripts/main.lua', 'Binaries/Win64/Mods/Y/enabled.txt'));
        expect(result.target).toBe('ue4ssMods');
        expect(result.files).toHaveLength(3);
    });

    it('never plans two files onto the same destination', () => {
        const result = plan(entries('Content/Paks/~mods/x.pak', '~mods/X.pak'));
        expect(result.files).toHaveLength(1);
        expect(result.skipped[0]?.reason).toContain('same destination');
    });

    it('returns no files for an archive with only docs', () => {
        const result = plan(entries('readme.txt', 'screenshot.png'));
        expect(result.files).toEqual([]);
        expect(result.skipped).toHaveLength(2);
    });
});

describe('planInstall (explicit targets)', () => {
    it.each([
        ['gameRoot', 'x.pak'],
        ['projectRoot', 'Pal/x.pak'],
        ['binaries', 'Pal/Binaries/x.pak'],
        ['content', 'Pal/Content/x.pak'],
        ['paks', 'Pal/Content/Paks/x.pak'],
        ['pakMods', 'Pal/Content/Paks/~mods/x.pak'],
        ['logicMods', 'Pal/Content/Paks/LogicMods/x.pak'],
        ['ue4ssMods', 'Pal/Binaries/Win64/Mods/x.pak'],
        ['movies', 'Pal/Content/Movies/x.pak'],
        ['splash', 'Pal/Content/Splash/x.pak'],
    ] as const)('%s places files under its folder', (target, dest) => {
        const result = plan(entries('Wrapper/x.pak'), { target });
        expect(result.target).toBe(target);
        expect(dests(result)).toEqual([dest]);
    });

    it('does not duplicate the target folder name', () => {
        expect(dests(plan(entries('~mods/x.pak'), { target: 'pakMods' }))).toEqual(['Pal/Content/Paks/~mods/x.pak']);
        expect(dests(plan(entries('Content/Paks/x.pak'), { target: 'content' }))).toEqual(['Pal/Content/Paks/x.pak']);
        expect(dests(plan(entries('Binaries/Win64/x.dll'), { target: 'binaries' }))).toEqual(['Pal/Binaries/Win64/x.dll']);
        expect(dests(plan(entries('Pal/Content/x.pak'), { target: 'gameRoot' }))).toEqual(['Pal/Content/x.pak']);
    });

    it('accepts any file type when the user picked the folder', () => {
        expect(dests(plan(entries('dwmapi.dll', 'tool.exe'), { target: 'binaries' }))).toEqual(['Pal/Binaries/dwmapi.dll', 'Pal/Binaries/tool.exe']);
    });

    it('wraps a bare UE4SS mod into its own folder', () => {
        expect(dests(plan(entries('Scripts/main.lua'), { target: 'ue4ssMods', name: 'Lua Thing' }))).toEqual([
            'Pal/Binaries/Win64/Mods/Lua Thing/Scripts/main.lua',
        ]);
        expect(dests(plan(entries('Mods/A/Scripts/main.lua'), { target: 'ue4ssMods', layout: nested }))).toEqual([
            'Pal/Binaries/Win64/ue4ss/Mods/A/Scripts/main.lua',
        ]);
    });
});

describe('planInstall (DNA:UE)', () => {
    it('installs a plugin folder with a manifest into DNA/Mods/<folder>', () => {
        const result = plan(entries('DekCNS/DekCNS.dll', 'DekCNS/manifest.json', 'DekCNS/config.schema.jsonc', 'DekCNS/Paks/DekCNS_P.pak', 'DekCNS/README.md'), { layout: dna });
        expect(result.target).toBe('dnaMods');
        expect(dests(result).sort()).toEqual([
            'Pal/DNA/Mods/DekCNS/DekCNS.dll',
            'Pal/DNA/Mods/DekCNS/Paks/DekCNS_P.pak',
            'Pal/DNA/Mods/DekCNS/README.md',
            'Pal/DNA/Mods/DekCNS/config.schema.jsonc',
            'Pal/DNA/Mods/DekCNS/manifest.json',
        ]);
    });

    it('installs a JSON-only folder with a manifest as a DataPatcher patch mod', () => {
        const result = plan(
            entries('StellarBladeTuner-1.2/StellarBladeTuner/manifest.json', 'StellarBladeTuner-1.2/StellarBladeTuner/eve.jsonc', 'StellarBladeTuner-1.2/StellarBladeTuner/config.schema.jsonc', 'StellarBladeTuner-1.2/StellarBladeTuner/icon.png'),
            { layout: dna },
        );
        expect(result.target).toBe('dnaPatches');
        expect(dests(result).sort()).toEqual([
            'Pal/DNA/Patches/StellarBladeTuner/config.schema.jsonc',
            'Pal/DNA/Patches/StellarBladeTuner/eve.jsonc',
            'Pal/DNA/Patches/StellarBladeTuner/icon.png',
            'Pal/DNA/Patches/StellarBladeTuner/manifest.json',
        ]);
    });

    it('names a mod packed without its folder after the mod', () => {
        const result = plan(entries('manifest.jsonc', 'BP_Mod_P.pak', 'BP_Mod_P.utoc', 'BP_Mod_P.ucas'), { layout: dna, name: 'Faster Eve' });
        expect(result.target).toBe('dnaMods');
        expect(dests(result)).toEqual(['Pal/DNA/Mods/Faster Eve/BP_Mod_P.pak', 'Pal/DNA/Mods/Faster Eve/BP_Mod_P.ucas', 'Pal/DNA/Mods/Faster Eve/BP_Mod_P.utoc', 'Pal/DNA/Mods/Faster Eve/manifest.jsonc']);
    });

    it('installs several mod folders of one archive, each where it belongs', () => {
        const result = plan(entries('ModA/manifest.json', 'ModA/ModA.dll', 'PatchB/plugin.json', 'PatchB/data.json', 'readme.txt'), { layout: dna });
        expect(dests(result).sort()).toEqual(['Pal/DNA/Mods/ModA/ModA.dll', 'Pal/DNA/Mods/ModA/manifest.json', 'Pal/DNA/Patches/PatchB/data.json', 'Pal/DNA/Patches/PatchB/plugin.json']);
        expect(result.skipped).toEqual([{ path: 'readme.txt', reason: 'Documentation file' }]);
    });

    it('maps a top-level DNA/ folder (bare, wrapped or under the project folder) onto the project, never into DNA/Saved', () => {
        const result = plan(entries('DNA/Mods/X/X.dll', 'DNA/Patches/Y/y.jsonc', 'DNA/Saved/Mods/X/config.jsonc'), { layout: steam });
        expect(result.target).toBe('dnaMods');
        expect(dests(result)).toEqual(['Pal/DNA/Mods/X/X.dll', 'Pal/DNA/Patches/Y/y.jsonc']);
        expect(result.skipped).toEqual([{ path: 'DNA/Saved/Mods/X/config.jsonc', reason: expect.stringContaining("DNA's Saved folder") }]);

        const wrapped = plan(entries('MyMod v2/Pal/DNA/Patches/Y/a.jsonc', 'MyMod v2/Pal/DNA/Patches/Y/b.jsonc'), { layout: dna });
        expect(wrapped.target).toBe('dnaPatches');
        expect(dests(wrapped)).toEqual(['Pal/DNA/Patches/Y/a.jsonc', 'Pal/DNA/Patches/Y/b.jsonc']);
    });

    it("never lets an archive write over the app's own records or backups in the game root", () => {
        const archive = entries('uemodhub.json', 'UEModHub.modloader.json', 'uemodhub.json.123.abc.tmp', 'palhub.config.json', 'uemodhub-backups/nexus-1/x.pak', 'uemodhub.backup/ue4ss/dwmapi.dll', 'Pal/Content/Paks/~mods/ok_P.pak');
        const result = plan(archive, { target: 'gameRoot' });
        expect(dests(result)).toEqual(['Pal/Content/Paks/~mods/ok_P.pak']);
        expect(result.skipped.map((s) => s.path).sort()).toEqual(
            ['UEModHub.modloader.json', 'palhub.config.json', 'uemodhub-backups/nexus-1/x.pak', 'uemodhub.backup/ue4ss/dwmapi.dll', 'uemodhub.json', 'uemodhub.json.123.abc.tmp'].sort(),
        );
        expect(result.skipped.every((s) => s.reason.includes("UE Mod Hub's own files"))).toBe(true);
        // Only the root: a mod's own file of that name deeper in the tree is fine.
        expect(dests(plan(entries('Pal/Content/uemodhub.json'), { target: 'gameRoot' }))).toEqual(['Pal/Content/uemodhub.json']);
    });

    it('treats Mods/<mod>/manifest.json as DNA only for games with DNA support', () => {
        const archive = entries('Mods/CoolMod/manifest.json', 'Mods/CoolMod/CoolMod.dll');
        expect(dests(plan(archive, { layout: dna }))).toEqual(['Pal/DNA/Mods/CoolMod/CoolMod.dll', 'Pal/DNA/Mods/CoolMod/manifest.json']);
        expect(dests(plan(archive, { layout: steam }))).toEqual(['Pal/Binaries/Win64/Mods/CoolMod/CoolMod.dll', 'Pal/Binaries/Win64/Mods/CoolMod/manifest.json']);
    });

    it('does not take over UE4SS mods or games without DNA', () => {
        expect(plan(entries('MyLua/Scripts/main.lua', 'MyLua/manifest.json'), { layout: dna }).target).toBe('ue4ssMods');
        expect(plan(entries('Mods/MyLua/Scripts/main.lua', 'Mods/MyLua/manifest.json'), { layout: dna }).target).toBe('ue4ssMods');
        expect(plan(entries('Mods/MyLua/enabled.txt', 'Mods/MyLua/manifest.json', 'Mods/MyLua/x.dll'), { layout: dna }).target).toBe('ue4ssMods');
        expect(plan(entries('MyPak_P.pak', 'MyPak_P.json'), { layout: dna }).target).toBe('pakMods');
        const noDna = plan(entries('X/manifest.json', 'X/X_P.pak'), { layout: steam });
        expect(noDna.target).toBe('pakMods');
        expect(dests(noDna).sort()).toEqual(['Pal/Content/Paks/~mods/X_P.pak', 'Pal/Content/Paks/~mods/manifest.json']);
    });

    it('explicit dnaMods / dnaPatches always work and keep the mod in its own folder', () => {
        expect(dests(plan(entries('eve.jsonc', 'shops.jsonc'), { target: 'dnaPatches', name: 'Tuner' }))).toEqual([
            'Pal/DNA/Patches/Tuner/eve.jsonc',
            'Pal/DNA/Patches/Tuner/shops.jsonc',
        ]);
        expect(dests(plan(entries('Patches/Tuner/eve.jsonc'), { target: 'dnaPatches' }))).toEqual(['Pal/DNA/Patches/Tuner/eve.jsonc']);
        expect(dests(plan(entries('Mods/A/A.dll', 'Mods/B/B.dll'), { target: 'dnaMods' }))).toEqual(['Pal/DNA/Mods/A/A.dll', 'Pal/DNA/Mods/B/B.dll']);
        const saved = plan(entries('DNA/Saved/DNA.jsonc', 'DNA/Mods/A/A.dll'), { target: 'projectRoot' });
        expect(dests(saved)).toEqual(['Pal/DNA/Mods/A/A.dll']);
        expect(saved.skipped.map((s) => s.path)).toEqual(['DNA/Saved/DNA.jsonc']);
    });
});

describe('folderNameFor', () => {
    it.each([
        ['My Mod', 'My Mod'],
        ['a/b\\c:d', 'a_b_c_d'],
        ['trailing...', 'trailing'],
        ['', 'Mod'],
        ['CON', 'Mod'],
        ['!!!', '_'],
    ])('%s -> %s', (input, output) => {
        expect(folderNameFor(input)).toBe(output);
    });
});
