/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/i18n/i18n.test.ts
* 
* Tests for the i18n translate function covering interpolation, base variables and plural forms.
* 
*/
import { describe, expect, it } from 'vitest';
import { isMessageKey, resolveLocale, translate } from './index';

describe('i18n', () => {
    it('shows the keys themselves in the dev locale', () => {
        expect(resolveLocale('dev')).toBe('dev');
        expect(translate('dev', 'settings.title')).toBe('settings.title');
        expect(translate('dev', 'activity.failedCount', { count: 3 })).toBe('activity.failedCount');
    });

    it('interpolates and applies base variables', () => {
        expect(translate('en', 'updater.available', { version: '1.2.3' })).toBe('Version 1.2.3 is available');
        expect(translate('en', 'onboarding.title')).toBe('Welcome to UE Mod Hub');
    });

    it('selects plural forms', () => {
        expect(translate('en', 'logs.lines', { count: 1 })).toBe('1 line');
        expect(translate('en', 'logs.lines', { count: 1200 })).toBe('1,200 lines');
        expect(translate('en', 'gameSwitcher.mods', { count: 0, enabled: 0 })).toBe('No mods installed');
    });

    it('falls back to English and to the key', () => {
        expect(resolveLocale('en-GB')).toBe('en');
        expect(resolveLocale('xx')).toBe('en');
        expect(translate('de', 'common.cancel')).toBe('Cancel');
        expect(isMessageKey('nope.nothing')).toBe(false);
        expect(isMessageKey('ue4ss.sections.General.UseCache.name')).toBe(true);
    });

    it('inserts identifiers without number formatting', () => {
        expect(translate('en', 'common.modNumber', { id: 12345 })).toBe('#12345');
        expect(translate('en', 'nxm.loader.file', { fileId: 98765, modId: 12345 })).toBe('File #98765 · Nexus Mods page #12345');
        expect(translate('en', 'logs.lines', { count: 12345 })).toBe('12,345 lines');
    });

    it('leaves unknown placeholders intact', () => {
        expect(translate('en', 'updater.available')).toBe('Version {version} is available');
    });
});
