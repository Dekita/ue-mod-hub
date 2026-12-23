/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/shared/settings.test.ts
*
* The schemas, defaults and merge derived from the one settings definition.
*
*/
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { buildSettingsSchema, buildTolerantSettingsSchema, defaultSettings, mergeSettingsPatch, settingsPatchSchema } from './settings';

const defaults = defaultSettings('C:\\cache');

describe('settings definition', () => {
    it('gives the documented defaults', () => {
        expect(defaults).toEqual({
            locale: 'en',
            appearance: { theme: 'auto', background: 'active:1', backgroundOpacity: 0.35, textFont: 'lexend', headingFont: 'same', textSize: 'md' },
            startup: { launchAtLogin: false, startMinimized: false, minimizeToTray: false },
            integrations: { nxmLinks: false, discordRpc: true, userCount: false },
            updates: { auto: true, checkGames: false },
            network: { proxy: 'system', proxyUrl: '' },
            installs: { skipManaged: true },
            devtools: false,
            onboarded: false,
            cacheDir: 'C:\\cache',
            activeGameId: null,
        });
    });

    it('accepts its own defaults, and every schema covers every setting', () => {
        expect(buildSettingsSchema().parse(defaults)).toEqual(defaults);
        expect(buildTolerantSettingsSchema(defaults).parse({})).toEqual(defaults);
        // Patchable: everything but the two settings that have their own command.
        expect(Object.keys(settingsPatchSchema.shape).sort()).toEqual(
            Object.keys(defaults)
                .filter((key) => key !== 'cacheDir' && key !== 'activeGameId')
                .sort(),
        );
    });

    it('recovers single settings, and a group with a rule as a whole', () => {
        const tolerant = buildTolerantSettingsSchema(defaults);
        const read = tolerant.parse({
            locale: 5,
            appearance: { theme: 'ocean', textSize: 'huge' },
            startup: 'nope',
            network: { proxy: 'custom', proxyUrl: 'not an address' },
            devtools: true,
        });
        expect(read.locale).toBe('en');
        expect(read.appearance).toEqual({ ...defaults.appearance, theme: 'ocean' });
        expect(read.startup).toEqual(defaults.startup);
        expect(read.network).toEqual(defaults.network);
        expect(read.devtools).toBe(true);
    });

    it('applies the stricter schema a caller gives for one setting', () => {
        const strict = buildSettingsSchema({ cacheDir: z.string().refine((value) => value.startsWith('D:'), 'refused') });
        expect(strict.safeParse(defaults).success).toBe(false);
        expect(buildSettingsSchema().safeParse({ ...defaults, network: { proxy: 'custom', proxyUrl: 'nope' } }).success).toBe(false);
    });

    it('rejects unknown and unpatchable settings in a patch', () => {
        expect(settingsPatchSchema.safeParse({ startup: { minimizeToTray: true } }).success).toBe(true);
        expect(settingsPatchSchema.safeParse({ cacheDir: 'C:\\x' }).success).toBe(false);
        expect(settingsPatchSchema.safeParse({ activeGameId: 'a' }).success).toBe(false);
        expect(settingsPatchSchema.safeParse({ startup: { unknown: true } }).success).toBe(false);
    });

    it('merges a group setting by setting and leaves the current object alone', () => {
        const next = mergeSettingsPatch(defaults, { network: { proxy: 'none' }, devtools: true });
        expect(next.network).toEqual({ proxy: 'none', proxyUrl: '' });
        expect(next.devtools).toBe(true);
        expect(defaults.network.proxy).toBe('system');
        expect(mergeSettingsPatch(defaults, { appearance: { background: null } }).appearance.background).toBeNull();
    });
});
