import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTempDir } from '../testing/fake-core';
import { AUTOSTART_DESKTOP_FILE, NXM_DESKTOP_FILE, desktopExecArg, setLinuxLaunchAtLogin, setLinuxNxmHandler } from './linux-desktop';

let temp: { dir: string; cleanup: () => void };
beforeEach(() => {
    temp = makeTempDir('linux-desktop');
});
afterEach(() => temp.cleanup());

describe('linux desktop files', () => {
    it('quotes Exec arguments as the Desktop Entry spec asks', () => {
        expect(desktopExecArg('/home/deck/Apps/UE Mod Hub.AppImage')).toBe('"/home/deck/Apps/UE Mod Hub.AppImage"');
        expect(desktopExecArg('/a/$b"c')).toBe('"/a/\\\\$b\\\\"c"');
    });

    it('writes the nxm handler and makes it the default, and removes it again', async () => {
        const calls: string[][] = [];
        const env = { home: temp.dir, executable: '/home/deck/UE Mod Hub.AppImage', run: async (file: string, args: string[]) => void calls.push([file, ...args]) };
        await setLinuxNxmHandler(true, env);
        const file = join(temp.dir, '.local', 'share', 'applications', NXM_DESKTOP_FILE);
        const text = readFileSync(file, 'utf8');
        expect(text).toContain('Exec="/home/deck/UE Mod Hub.AppImage" %u');
        expect(text).toContain('MimeType=x-scheme-handler/nxm;');
        expect(calls).toContainEqual(['xdg-mime', 'default', NXM_DESKTOP_FILE, 'x-scheme-handler/nxm']);
        await setLinuxNxmHandler(false, env);
        expect(existsSync(file)).toBe(false);
    });

    it('fails when xdg-mime is missing, so the log says why links do not open', async () => {
        const env = { home: temp.dir, executable: '/x.AppImage', run: async (file: string) => (file === 'xdg-mime' ? Promise.reject(new Error('ENOENT')) : undefined) };
        await expect(setLinuxNxmHandler(true, env)).rejects.toThrow('ENOENT');
    });

    it('adds and removes the autostart entry under XDG_CONFIG_HOME', async () => {
        const env = { home: temp.dir, executable: '/x.AppImage', configHome: join(temp.dir, 'cfg') };
        await setLinuxLaunchAtLogin(true, env);
        const file = join(temp.dir, 'cfg', 'autostart', AUTOSTART_DESKTOP_FILE);
        expect(readFileSync(file, 'utf8')).toContain('Exec="/x.AppImage"');
        await setLinuxLaunchAtLogin(false, env);
        expect(existsSync(file)).toBe(false);
    });
});
