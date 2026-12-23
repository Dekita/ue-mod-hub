import { describe, expect, it } from 'vitest';
import type { ResolvedGame } from '../core';
import { launchPlan } from './launch';

const game = (platform: 'steam' | 'epic', appId: string | null, launchViaStore = false): ResolvedGame =>
    ({ id: 'g', name: 'Palworld', platform, target: { appId, launchViaStore }, paths: { exe: '/games/Palworld/Palworld.exe', root: '/games/Palworld' } }) as unknown as ResolvedGame;

describe('launchPlan', () => {
    it('runs the exe on Windows unless the config asks for Steam', () => {
        expect(launchPlan(game('steam', '1623730'), 'win32')).toEqual({ kind: 'exe', exe: '/games/Palworld/Palworld.exe', cwd: '/games/Palworld' });
        expect(launchPlan(game('steam', '1623730', true), 'win32')).toEqual({ kind: 'store', url: 'steam://rungameid/1623730' });
    });

    it('always goes through Steam on Linux, and says why when it cannot', () => {
        expect(launchPlan(game('steam', '1623730'), 'linux')).toEqual({ kind: 'store', url: 'steam://rungameid/1623730' });
        expect(() => launchPlan(game('steam', null), 'linux')).toThrow('only be started from Steam on Linux');
        expect(() => launchPlan(game('epic', null), 'linux')).toThrow('only be started from Steam on Linux');
    });
});
