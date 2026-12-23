/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/game/labels.test.ts
* 
* Tests for game display names by variant and the platform label.
* 
*/
import { describe, expect, it } from 'vitest';
import { translate } from '@/i18n';
import type { TFunction } from '@/i18n';
import { gameDisplayName, gamePlatformLabel } from './labels';

const t: TFunction = (key, vars) => translate('en', key, vars);

describe('gameDisplayName', () => {
    it('names each variant', () => {
        expect(gameDisplayName({ name: 'Palworld', variant: 'game' }, t)).toBe('Palworld');
        expect(gameDisplayName({ name: 'Palworld', variant: 'server' }, t)).toBe('Palworld Dedicated Server');
        expect(gameDisplayName({ name: 'Stellar Blade', variant: 'demo' }, t)).toBe('Stellar Blade Demo');
    });

    it('keeps a name that already says its variant', () => {
        expect(gameDisplayName({ name: 'Palworld Dedicated Server', variant: 'server' }, t)).toBe('Palworld Dedicated Server');
        expect(gameDisplayName({ name: 'Stellar Blade Demo', variant: 'demo' }, t)).toBe('Stellar Blade Demo');
    });
});

describe('gamePlatformLabel', () => {
    it('is the store only', () => {
        expect(gamePlatformLabel({ platform: 'steam' }, t)).toBe('Steam');
    });
});
