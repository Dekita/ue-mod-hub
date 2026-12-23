/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/base/paths.test.ts
*
* Tests for clearing the scratch folder at start-up.
*
*/
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { wipeTempDir } from './paths';

let dir: string;
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'uemh-temp-'));
});
afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
});

describe('wipeTempDir', () => {
    it('removes what an earlier run left, and keeps the folder and what this run adds meanwhile', async () => {
        mkdirSync(join(dir, 'stage-abc', 'Pal'), { recursive: true });
        writeFileSync(join(dir, 'stage-abc', 'Pal', 'a.pak'), 'x');
        writeFileSync(join(dir, 'game-config-1.zip'), 'x');
        const wiping = wipeTempDir(dir);
        // created by a job of this run after the wipe listed the folder
        mkdirSync(join(dir, 'stage-new'));
        expect(await wiping).toEqual([]);
        expect(readdirSync(dir)).toEqual(['stage-new']);
    });

    it('is quiet about a folder that is not there', async () => {
        expect(await wipeTempDir(join(dir, 'missing'))).toEqual([]);
        expect(existsSync(join(dir, 'missing'))).toBe(false);
    });
});
