/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/detect.test.ts
* 
* Tests for game detection helpers, including system locations and reading Steam build ids.
* 
*/
import { mkdtempSync, rmSync, utimesSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { epicManifestDir, readSteamBuildId, systemTool } from './detect';

describe('system locations', () => {
    it('runs system tools from System32 and finds Epic manifests through PROGRAMDATA', () => {
        expect(systemTool('reg', { SystemRoot: 'D:\\Win' })).toBe(join('D:\\Win', 'System32', 'reg.exe'));
        expect(epicManifestDir({ PROGRAMDATA: 'E:\\PD' })).toBe(join('E:\\PD', 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests'));
    });
});

describe('readSteamBuildId', () => {
    it('re-reads the app manifest only when it changes', async () => {
        const lib = mkdtempSync(join(tmpdir(), 'uemh-acf-'));
        try {
            const root = join(lib, 'steamapps', 'common', 'Palworld');
            mkdirSync(root, { recursive: true });
            const acf = join(lib, 'steamapps', 'appmanifest_1.acf');
            const write = (build: string, time: number): void => {
                writeFileSync(acf, `"AppState" { "appid" "1" "installdir" "Palworld" "buildid" "${build}" }`);
                utimesSync(acf, time, time);
            };
            write('100', 1000);
            expect(await readSteamBuildId(root, '1')).toBe('100');
            write('200', 2000);
            expect(await readSteamBuildId(root, '1')).toBe('200');
            rmSync(acf);
            expect(await readSteamBuildId(root, '1')).toBeNull();
        } finally {
            rmSync(lib, { recursive: true, force: true });
        }
    });
});
