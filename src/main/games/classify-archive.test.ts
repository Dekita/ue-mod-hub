import { describe, expect, it } from 'vitest';
import { versionFromFileName } from '../modloader/source';
import { classifyArchive } from './configs';

const files = (...paths: string[]) => paths.map((path) => ({ path, isDirectory: path.endsWith('/'), sizeBytes: 1 }));

describe('classifyArchive', () => {
    it('tells game configs, mod loaders, DNA parts and mods apart', () => {
        expect(classifyArchive(files('my-game/game.json', 'my-game/card.webp'))).toEqual({ kind: 'config' });
        expect(classifyArchive(files('ue4ss/UE4SS.dll', 'dwmapi.dll', 'ue4ss/Mods/mods.txt'))).toEqual({ kind: 'loader', loader: 'ue4ss', part: false });
        expect(classifyArchive(files('README.txt', 'SB/Binaries/Win64/version.dll', 'SB/DNA/DNA.dll'))).toEqual({ kind: 'loader', loader: 'dna', part: false });
        expect(classifyArchive(files('SB/DNA/Profiles/StellarBlade.json'))).toEqual({ kind: 'loader', loader: 'dna', part: true });
        // A DNA mod (it goes into DNA/Mods) and a UE4SS mod are mods.
        expect(classifyArchive(files('SB/DNA/Mods/CoolMod/mod.json'))).toEqual({ kind: 'mod' });
        expect(classifyArchive(files('Mods/MyLua/Scripts/main.lua', 'Mods/MyLua/enabled.txt'))).toEqual({ kind: 'mod' });
        expect(classifyArchive(files('MyMod_P.pak'))).toEqual({ kind: 'mod' });
    });
});

describe('versionFromFileName', () => {
    it('reads the version from a release file name', () => {
        expect(versionFromFileName('UE4SS_v3.0.1.zip')).toBe('v3.0.1');
        expect(versionFromFileName('UE4SS_v3.1.0-6.zip')).toBe('v3.1.0-6');
        expect(versionFromFileName('DNA-1.2.0-StellarBlade.zip')).toBe('1.2.0');
        expect(versionFromFileName('DNA-SB-Config.zip')).toBe('local');
    });
});
