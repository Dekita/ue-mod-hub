/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/modloader/leftovers.test.ts
*
* Tests for telling an installed UE4SS from what an uninstall leaves, and for clearing its leftovers.
*
*/
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ResolvedGame } from '../core';
import { hasUe4ssFiles, ue4ssDriver } from './drivers';
import { emptyRecord, readRecord, writeRecord } from './record';
import { uninstallLoader } from './uninstall';

const BIN = 'Pal/Binaries/Win64';

let root: string;
beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'uemh-leftovers-'));
    mkdirSync(join(root, ...BIN.split('/')), { recursive: true });
});
afterEach(() => {
    rmSync(root, { recursive: true, force: true });
});

const at = (rel: string): string => join(root, ...rel.split('/'));
function put(rel: string, content = 'x'): void {
    mkdirSync(dirname(at(rel)), { recursive: true });
    writeFileSync(at(rel), content);
}
const game = (): ResolvedGame => ({ paths: { root, binaries: at(BIN) } }) as ResolvedGame;

/** A UE4SS 3.1+ install as the app records it: the proxy beside the exe, everything else in `ue4ss`. */
async function installNested(): Promise<void> {
    const files = [`${BIN}/dwmapi.dll`, `${BIN}/ue4ss/UE4SS.dll`, `${BIN}/ue4ss/UE4SS-settings.ini`, `${BIN}/ue4ss/Mods/mods.txt`];
    for (const file of files) put(file);
    const record = emptyRecord();
    record.loaders.ue4ss = { files, dirs: [`${BIN}/ue4ss`, `${BIN}/ue4ss/Mods`], installedVersion: '3.1.0', installedFrom: 'github', installedAt: '', backups: [] };
    await writeRecord(root, record);
}

describe('hasUe4ssFiles', () => {
    it("finds UE4SS by its own binaries, in either layout", async () => {
        expect(await hasUe4ssFiles(at(BIN))).toBe(false);
        put(`${BIN}/ue4ss/UE4SS.dll`);
        expect(await hasUe4ssFiles(at(BIN))).toBe(true);
        rmSync(at(`${BIN}/ue4ss`), { recursive: true });
        put(`${BIN}/UE4SS.dll`);
        expect(await hasUe4ssFiles(at(BIN))).toBe(true);
    });

    it('does not take a dwmapi.dll alone for UE4SS: other tools load through a proxy of that name', async () => {
        put(`${BIN}/dwmapi.dll`);
        expect(await hasUe4ssFiles(at(BIN))).toBe(false);
        put(`${BIN}/UE4SS.dll`);
        expect(await hasUe4ssFiles(at(BIN))).toBe(true);
    });

    it('does not take a ue4ss folder that only holds a log or the player\'s mods for an installed UE4SS', async () => {
        put(`${BIN}/ue4ss/UE4SS.log`, 'log');
        put(`${BIN}/ue4ss/Mods/MyMod/Scripts/main.lua`, 'lua');
        expect(await hasUe4ssFiles(at(BIN))).toBe(false);
    });
});

describe('uninstalling the nested UE4SS layout', () => {
    it('removes the log UE4SS wrote and the empty folders, so nothing reads as installed afterwards', async () => {
        await installNested();
        put(`${BIN}/ue4ss/UE4SS.log`, 'written by a game run');
        const result = await uninstallLoader(root, 'ue4ss', { leftovers: ue4ssDriver.leftovers?.(game()) });
        expect(result.recorded).toBe(true);
        expect(existsSync(at(`${BIN}/ue4ss`))).toBe(false);
        expect(await hasUe4ssFiles(at(BIN))).toBe(false);
        expect((await readRecord(root))?.loaders.ue4ss).toBeUndefined();
    });

    it("keeps the player's own files, and still does not read as installed", async () => {
        await installNested();
        put(`${BIN}/ue4ss/UE4SS.log`, 'log');
        put(`${BIN}/ue4ss/Mods/MyMod/Scripts/main.lua`, 'my mod');
        await uninstallLoader(root, 'ue4ss', { leftovers: ue4ssDriver.leftovers?.(game()) });
        expect(existsSync(at(`${BIN}/ue4ss/UE4SS.log`))).toBe(false);
        expect(existsSync(at(`${BIN}/ue4ss/Mods/MyMod/Scripts/main.lua`))).toBe(true);
        expect(await hasUe4ssFiles(at(BIN))).toBe(false);
    });

    it('leaves the log alone without a recorded install to remove', async () => {
        put(`${BIN}/ue4ss/UE4SS.log`, 'log');
        const result = await uninstallLoader(root, 'ue4ss', { leftovers: ue4ssDriver.leftovers?.(game()) });
        expect(result.recorded).toBe(false);
        expect(existsSync(at(`${BIN}/ue4ss/UE4SS.log`))).toBe(true);
    });
});
