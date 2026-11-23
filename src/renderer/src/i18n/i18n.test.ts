import { describe, expect, it } from 'vitest';
import { isMessageKey, resolveLocale, translate } from './index';

describe('i18n', () => {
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

    it('leaves unknown placeholders intact', () => {
        expect(translate('en', 'updater.available')).toBe('Version {version} is available');
    });
});
