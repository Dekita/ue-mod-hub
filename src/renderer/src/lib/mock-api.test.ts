/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/lib/mock-api.test.ts
*
* The browser mock refuses what main's router refuses: unknown commands and arguments that do not
* match the contract.
*
*/
// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';
import type { PreloadApi } from '@shared/contract';
import { installMockApi } from './mock-api';

type LooseInvoke = (command: string, args?: unknown) => Promise<{ ok: boolean; value?: unknown; error?: { code: string; message: string } }>;
let invoke: LooseInvoke;

beforeAll(() => {
    installMockApi();
    invoke = (window as unknown as { api: PreloadApi }).api.invoke as unknown as LooseInvoke;
});

describe('mock api', () => {
    it('answers a valid call', async () => {
        const result = await invoke('settings.update', { patch: { devtools: true } });
        expect(result).toMatchObject({ ok: true, value: { devtools: true } });
    });

    it('refuses arguments the contract does not allow, with the router’s error', async () => {
        expect(await invoke('settings.update', { patch: { cacheDir: 'D:/x' } })).toMatchObject({ ok: false, error: { code: 'INVALID_ARGS', message: expect.stringMatching(/^Invalid arguments for settings\.update: /) } });
        expect(await invoke('settings.update', { patch: {}, extra: 1 })).toMatchObject({ ok: false, error: { code: 'INVALID_ARGS' } });
        expect(await invoke('settings.update')).toMatchObject({ ok: false, error: { code: 'INVALID_ARGS' } });
        expect(await invoke('jobs.cancel', { jobId: '' })).toMatchObject({ ok: false, error: { code: 'INVALID_ARGS' } });
        expect(await invoke('settings.get', { unexpected: true })).toMatchObject({ ok: false, error: { code: 'INVALID_ARGS' } });
    });

    it('refuses names that are not commands, inherited ones included', async () => {
        for (const name of ['nope', '__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
            expect(await invoke(name), name).toEqual({ ok: false, error: { code: 'INVALID_ARGS', message: 'Unknown command' } });
        }
    });
});
