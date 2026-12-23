import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTempDir } from '../testing/fake-core';
import { folderFromInput } from './fs';

let temp: { dir: string; cleanup: () => void };
beforeEach(() => {
    temp = makeTempDir('base-fs');
});
afterEach(() => temp.cleanup());

describe('folderFromInput', () => {
    it('drops quotes and turns a path to the exe into its folder', async () => {
        const game = join(temp.dir, 'Stellar Blade');
        mkdirSync(game);
        writeFileSync(join(game, 'SB.exe'), '');
        expect(await folderFromInput(`  "${game}"  `)).toBe(game);
        expect(await folderFromInput(`'${game}'`)).toBe(game);
        expect(await folderFromInput(`"${join(game, 'SB.exe')}"`)).toBe(game);
        expect(await folderFromInput(join(game, 'missing'))).toBe(join(game, 'missing'));
    });
});
