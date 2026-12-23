/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/plan/ue-profile.ts
* 
* Defines the built-in install rules that every Unreal game starts from, as data.
* 
* The built-in install rules every Unreal game starts from, as data. A game's game.json can add to
* these (see rule-engine.ts `mergeRules`). Decisions that look at the whole archive (wrapper
* folders, UE4SS and DNA:UE mod folders, the majority target) stay as code in planner.ts.
* 
*/
import type { InstallRules } from './rule-engine';

const PAK = ['pak', 'ucas', 'utoc', 'sig'];
/** Config files some pak mods ship next to the pak and read at runtime. */
const PAK_SIDECAR = ['json', 'ini', 'cfg', 'toml'];

export const UE_PROFILE: InstallRules = {
    junkNames: ['.ds_store', 'thumbs.db', 'desktop.ini'],
    junkFolders: ['__MACOSX'],
    junkGlobs: [],

    roots: {
        binaries: 'binaries',
        win64: 'platformBinaries',
        wingdk: 'platformBinaries',
        content: 'content',
        paks: 'paks',
        '~mods': 'pakMods',
        logicmods: 'logicMods',
        mods: 'ue4ssMods',
        // Refined per file by the planner (DNA/Mods → dnaMods, DNA/Patches → dnaPatches).
        dna: 'dnaRoot',
        movies: 'movies',
        splash: 'splash',
    },

    units: [],

    files: [
        { id: 'builtin:pak-logic', ext: PAK, fact: 'logicModMarker', to: 'logicMods' },
        { id: 'builtin:pak', ext: PAK, to: 'pakMods' },
        { id: 'builtin:movie', ext: ['bk2'], to: 'movies' },
        { id: 'builtin:splash', ext: ['bmp'], match: '**/*splash*', to: 'splash' },
        { id: 'builtin:pak-config-logic', ext: PAK_SIDECAR, besidePak: true, nonEmpty: true, fact: 'logicModMarker', to: 'logicMods' },
        { id: 'builtin:pak-config', ext: PAK_SIDECAR, besidePak: true, nonEmpty: true, to: 'pakMods' },
    ],

    fallback: [{ fact: 'logicModMarker', to: 'logicMods' }, { to: 'pakMods' }],

    targetNeeds: {
        ue4ssMods: 'ue4ss',
        // LogicMods are loaded by UE4SS's BPModLoaderMod.
        logicMods: 'ue4ss',
        dnaMods: 'dna',
        dnaPatches: 'dna',
    },

    frameworks: {},

    /** File types the old app accepted anywhere (others only inside a recognised game folder). */
    knownExtensions: new Set([...PAK, 'txt', 'json', 'lua', 'md', 'bk2', 'bmp']),
    pakExtensions: new Set(PAK),
    docExtensions: new Set(['txt', 'md', 'pdf', 'url', 'html', 'htm', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'nfo', 'rtf']),
};
