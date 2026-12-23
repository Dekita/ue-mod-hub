/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/shell/linux-desktop.ts
*
* Linux desktop integration for the AppImage, which installs nothing on its own: a .desktop file
* that makes the app the nxm:// handler ("Mod manager download" on Nexus Mods), and one in
* ~/.config/autostart for launch at login (Electron's login-item setting does nothing on Linux).
* Both point at the AppImage file ($APPIMAGE), and are rewritten on every start so a moved
* AppImage keeps working.
*
*/
import { execFile } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const NXM_DESKTOP_FILE = 'ue-mod-hub-nxm.desktop';
export const AUTOSTART_DESKTOP_FILE = 'ue-mod-hub.desktop';

export interface LinuxDesktopEnv {
    home: string;
    /** The file to start: the AppImage when running from one, else the app executable. */
    executable: string;
    /** XDG_DATA_HOME / XDG_CONFIG_HOME when set. */
    dataHome?: string;
    configHome?: string;
    run?: (file: string, args: string[]) => Promise<void>;
}

/** One Exec argument, quoted and escaped as the Desktop Entry spec asks. */
export function desktopExecArg(arg: string): string {
    // Quoting rules first (\", \`, \$, \\ inside double quotes), then the string escape (\\ again).
    const quoted = `"${arg.replace(/(["`$\\])/g, '\\$1')}"`;
    return quoted.replace(/\\/g, '\\\\');
}

export function nxmDesktopEntry(executable: string): string {
    return [
        '[Desktop Entry]',
        'Type=Application',
        'Name=UE Mod Hub (Nexus Mods links)',
        'Comment=Opens "Mod manager download" links from Nexus Mods in UE Mod Hub',
        `Exec=${desktopExecArg(executable)} %u`,
        'Terminal=false',
        'NoDisplay=true',
        'MimeType=x-scheme-handler/nxm;',
        '',
    ].join('\n');
}

export function autostartDesktopEntry(executable: string): string {
    return ['[Desktop Entry]', 'Type=Application', 'Name=UE Mod Hub', `Exec=${desktopExecArg(executable)}`, 'Terminal=false', 'X-GNOME-Autostart-enabled=true', ''].join('\n');
}

const defaultRun = (file: string, args: string[]): Promise<void> =>
    new Promise((resolve, reject) => execFile(file, args, { timeout: 10_000, windowsHide: true }, (error) => (error ? reject(error) : resolve())));

const applicationsDir = (env: LinuxDesktopEnv): string => join(env.dataHome || join(env.home, '.local', 'share'), 'applications');
const autostartDir = (env: LinuxDesktopEnv): string => join(env.configHome || join(env.home, '.config'), 'autostart');

/** Makes the app the nxm:// handler, or removes its handler file. Throws when xdg-mime fails. */
export async function setLinuxNxmHandler(enabled: boolean, env: LinuxDesktopEnv): Promise<void> {
    const dir = applicationsDir(env);
    const file = join(dir, NXM_DESKTOP_FILE);
    const run = env.run ?? defaultRun;
    if (!enabled) {
        await rm(file, { force: true });
        await run('update-desktop-database', [dir]).catch(() => undefined);
        return;
    }
    await mkdir(dir, { recursive: true });
    await writeFile(file, nxmDesktopEntry(env.executable), 'utf8');
    // Not every desktop ships update-desktop-database; xdg-mime is what sets the default.
    await run('update-desktop-database', [dir]).catch(() => undefined);
    await run('xdg-mime', ['default', NXM_DESKTOP_FILE, 'x-scheme-handler/nxm']);
}

export async function setLinuxLaunchAtLogin(enabled: boolean, env: LinuxDesktopEnv): Promise<void> {
    const dir = autostartDir(env);
    const file = join(dir, AUTOSTART_DESKTOP_FILE);
    if (!enabled) return rm(file, { force: true });
    await mkdir(dir, { recursive: true });
    await writeFile(file, autostartDesktopEntry(env.executable), 'utf8');
}
