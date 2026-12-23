/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/base/container.test.ts
* 
* Tests for the service container that creates services and lets them read each other lazily.
* 
*/
import { describe, expect, it } from 'vitest';
import type { Core } from '../core';
import { createEventBus } from './events';
import { nullLogger } from './logger';
import { createContainer } from './container';
import { KeyedMutex } from './mutex';

describe('createContainer', () => {
    it('throws a clear error for a service read before it exists, and when one is missing at the end', () => {
        const { core, provide, assertComplete } = createContainer({ paths: {} as Core['paths'], logger: nullLogger, events: createEventBus(), gameLocks: new KeyedMutex() });
        expect(() => core.games).toThrow('core.games was used before it was created');
        const jobs = {} as Core['jobs'];
        provide('jobs', jobs);
        expect(core.jobs).toBe(jobs);
        expect(() => provide('jobs', jobs)).toThrow('created twice');
        expect(() => assertComplete()).toThrow(/services not created: settings, secrets/);
    });
});
