import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTempDir } from '../testing/fake-core';
import { exeNamesInCmdline, parseTasklist, runningImageNames } from './process';

let temp: { dir: string; cleanup: () => void };
beforeEach(() => {
    temp = makeTempDir('process');
});
afterEach(() => temp.cleanup());

describe('running games', () => {
    it('reads tasklist output on Windows', () => {
        expect(parseTasklist('"Palworld.exe","1234","Console","1","10,000 K"\r\n"explorer.exe","5"')).toEqual(new Set(['palworld.exe', 'explorer.exe']));
    });

    it('finds the Windows exe in a Wine command line, with either slash', () => {
        expect(exeNamesInCmdline('Z:\\home\\deck\\Steam\\Palworld\\Pal\\Binaries\\Win64\\Palworld-Win64-Shipping.exe\0-steam\0')).toEqual(['palworld-win64-shipping.exe']);
        expect(exeNamesInCmdline('/usr/bin/wine64\0/games/Palworld/Palworld.exe\0')).toEqual(['palworld.exe']);
        expect(exeNamesInCmdline('/usr/bin/bash\0-c\0echo')).toEqual([]);
    });

    it('lists exe names from /proc on Linux, skipping what it cannot read', async () => {
        const proc = join(temp.dir, 'proc');
        mkdirSync(join(proc, '100'), { recursive: true });
        writeFileSync(join(proc, '100', 'cmdline'), 'C:\\Games\\Palworld\\Palworld.exe\0');
        mkdirSync(join(proc, '200'));
        mkdirSync(join(proc, 'self'));
        expect(await runningImageNames(undefined, 'linux', proc)).toEqual(new Set(['palworld.exe']));
        expect(await runningImageNames(undefined, 'darwin')).toBeNull();
    });
});
