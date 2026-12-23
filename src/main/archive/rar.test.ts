/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/archive/rar.test.ts
* 
* Tests for RAR archive reading and extraction against a real WinRAR-made fixture.
* 
*/
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { nullLogger } from '../base/logger';
import { createArchiveService } from './index';

/** A real RAR5 archive made with WinRAR: Mods/CoolMod/{Scripts/main.lua, enabled.txt, dlls/data.bin (70 KB random)}. */
const FIXTURE = join(__dirname, 'testing', 'fixtures', 'sample.rar');
const DATA_SHA1 = '3bf0fbf7e8ea3180ed9a309d68d48bdb754744d6';

const archives = createArchiveService({ logger: nullLogger });
let dir: string;

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'uemh-rar-'));
});
afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
});

describe('rar archives', () => {
    it('lists entries with normalised paths', async () => {
        const entries = await archives.list(FIXTURE);
        expect(entries.map((e) => e.path)).toEqual([
            'Mods/',
            'Mods/CoolMod/',
            'Mods/CoolMod/Scripts/',
            'Mods/CoolMod/Scripts/main.lua',
            'Mods/CoolMod/dlls/',
            'Mods/CoolMod/dlls/data.bin',
            'Mods/CoolMod/enabled.txt',
        ]);
        expect(entries.find((e) => e.path === 'Mods/CoolMod/dlls/data.bin')?.sizeBytes).toBe(70_000);
    });

    it('extracts every file intact', async () => {
        const dest = join(dir, 'out');
        const progress: number[] = [];
        await archives.extract(FIXTURE, dest, { onProgress: (f) => progress.push(f) });
        expect(readFileSync(join(dest, 'Mods', 'CoolMod', 'Scripts', 'main.lua'), 'utf8')).toBe('print("hello")\n');
        expect(readFileSync(join(dest, 'Mods', 'CoolMod', 'enabled.txt'), 'utf8')).toBe('1\n');
        const data = readFileSync(join(dest, 'Mods', 'CoolMod', 'dlls', 'data.bin'));
        expect(createHash('sha1').update(data).digest('hex')).toBe(DATA_SHA1);
        expect(progress.at(-1)).toBe(1);
    });

    it('extracts only the requested file types', async () => {
        const dest = join(dir, 'only');
        await archives.extract(FIXTURE, dest, { extensions: ['lua'] });
        expect(existsSync(join(dest, 'Mods', 'CoolMod', 'Scripts', 'main.lua'))).toBe(true);
        expect(existsSync(join(dest, 'Mods', 'CoolMod', 'enabled.txt'))).toBe(false);
        expect(existsSync(join(dest, 'Mods', 'CoolMod', 'dlls', 'data.bin'))).toBe(false);
    });
});
