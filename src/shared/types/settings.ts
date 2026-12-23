/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/shared/types/settings.ts
* 
* User settings shared by main and renderer.
* Plain serialisable data only: it crosses IPC.
* 
*/
import type { TextSize } from '../fonts';

import type { ProxyMode } from '../proxy';

export interface Settings {
    locale: string;
    appearance: {
        /** Theme id, see renderer theme registry. */
        theme: string;
        /** Background image id, or null for none. */
        background: string | null;
        /** 0..1 */
        backgroundOpacity: number;
        /** Font for all text: a bundled font id (shared/fonts.ts), default 'lexend'. */
        textFont: string;
        /** Font for brand moments (app name in the title bar and on About): a bundled font id or 'same' (the default). */
        headingFont: string;
        /** Root text size. */
        textSize: TextSize;
    };
    startup: {
        launchAtLogin: boolean;
        startMinimized: boolean;
        minimizeToTray: boolean;
    };
    integrations: {
        /** Register as the handler for nxm:// links ("Mod manager download" on Nexus). */
        nxmLinks: boolean;
        discordRpc: boolean;
        /** Send the anonymous "active user" ping (install id + app version) that the user counter shows. */
        userCount: boolean;
    };
    updates: {
        auto: boolean;
        /** When the app starts, check the active game's mod loaders and mods for updates (off by default: it uses Nexus Mods requests). */
        checkGames: boolean;
    };
    installs: {
        /** When a mod would replace files the hub manages (another mod's, a mod loader's), "skip them" is the choice offered first. */
        skipManaged: boolean;
    };
    network: {
        /** How the app reaches the internet: the system's proxy settings, no proxy, or `proxyUrl`. */
        proxy: ProxyMode;
        /** scheme://host:port, used when `proxy` is 'custom' (see shared/proxy.ts). */
        proxyUrl: string;
    };
    /** Open devtools with the main window. */
    devtools: boolean;
    /** The first-run setup was completed or skipped. */
    onboarded: boolean;
    /** Absolute folder where downloaded archives are kept. Display only in the renderer. */
    cacheDir: string;
    activeGameId: string | null;
}

/** Settings changed through their own command rather than `settings.update` (`settings.pickCacheDir`, `games.setActive`). */
type UnpatchableSetting = 'cacheDir' | 'activeGameId';

/** Deep partial of Settings accepted by `settings.update`: derived, so a new setting is patchable without being listed again. */
export type SettingsPatch = {
    [K in Exclude<keyof Settings, UnpatchableSetting>]?: Settings[K] extends object ? Partial<Settings[K]> : Settings[K];
};
