/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/ipc.test.ts
*
* Tests for the IPC router: who may call, which commands exist, argument validation and what an
* error looks like on the wire.
*
*/
import type { BrowserWindow, IpcMainInvokeEvent, WebContents } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { COMMAND_NAMES } from '@shared/contract';
import { AppError } from '@shared/errors';
import type { Logger } from './core';
import { IpcRouter } from './ipc';

function fakeLogger(): Logger & { error: ReturnType<typeof vi.fn> } {
    const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), child: () => logger };
    return logger;
}

const sender = { id: 7 } as unknown as WebContents;
const event = { sender } as unknown as IpcMainInvokeEvent;
const win = { id: 1 } as unknown as BrowserWindow;

function makeRouter(trusted = true) {
    const logger = fakeLogger();
    const isTrusted = vi.fn(() => trusted);
    const windowFor = vi.fn(() => win);
    const router = new IpcRouter(logger, isTrusted, windowFor);
    return { router, logger, isTrusted, windowFor };
}

describe('IpcRouter.dispatch', () => {
    it('runs the handler with the parsed arguments and the calling window', async () => {
        const { router, windowFor } = makeRouter();
        const handler = vi.fn(() => undefined);
        router.handle('jobs.cancel', handler);
        expect(await router.dispatch(event, 'jobs.cancel', { jobId: 'j1' })).toEqual({ ok: true, value: undefined });
        expect(handler).toHaveBeenCalledWith({ jobId: 'j1' }, { sender, window: win });
        expect(windowFor).toHaveBeenCalledWith(sender);
    });

    it('rejects an untrusted sender before looking at the command or running a handler', async () => {
        const { router, isTrusted } = makeRouter(false);
        const handler = vi.fn(() => undefined);
        router.handle('jobs.cancel', handler);
        for (const [command, args] of [
            ['jobs.cancel', { jobId: 'j1' }],
            ['no.such.command', undefined],
            [42, undefined],
        ] as const) {
            expect(await router.dispatch(event, command, args)).toEqual({ ok: false, error: { code: 'FORBIDDEN', message: 'Untrusted sender' } });
        }
        expect(isTrusted).toHaveBeenCalledWith(event);
        expect(handler).not.toHaveBeenCalled();
    });

    it('rejects unknown commands and command names that are not strings', async () => {
        const { router } = makeRouter();
        for (const command of ['no.such.command', '', 'JOBS.CANCEL', ' jobs.cancel', 42, null, undefined, {}, ['jobs.cancel'], { toString: () => 'jobs.cancel' }]) {
            expect(await router.dispatch(event, command, undefined), String(command)).toEqual({ ok: false, error: { code: 'INVALID_ARGS', message: 'Unknown command' } });
        }
    });

    it('does not take names inherited from Object.prototype for commands', async () => {
        const { router, logger } = makeRouter();
        for (const command of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf', '__defineGetter__', 'prototype']) {
            expect(await router.dispatch(event, command, undefined), command).toEqual({ ok: false, error: { code: 'INVALID_ARGS', message: 'Unknown command' } });
        }
        // an unknown command is an expected refusal, not an internal failure
        expect(logger.error).not.toHaveBeenCalled();
    });

    it('answers UNSUPPORTED for a contract command without a handler', async () => {
        const { router } = makeRouter();
        expect(await router.dispatch(event, 'jobs.list', undefined)).toEqual({ ok: false, error: { code: 'UNSUPPORTED', message: 'Command not available: jobs.list' } });
        expect(router.missing()).toEqual(COMMAND_NAMES);
        router.handle('jobs.list', () => []);
        expect(router.missing()).not.toContain('jobs.list');
        expect(() => router.handle('jobs.list', () => [])).toThrow(/Duplicate IPC handler/);
    });

    it('rejects arguments the command schema does not accept, without running the handler', async () => {
        const { router } = makeRouter();
        const cancel = vi.fn(() => undefined);
        const list = vi.fn(() => []);
        router.handle('jobs.cancel', cancel);
        router.handle('jobs.list', list);
        const bad: unknown[] = [
            undefined,
            null,
            'j1',
            {},
            { jobId: '' },
            { jobId: 5 },
            { jobId: 'x'.repeat(201) },
            { jobId: 'j1', extra: true },
            [{ jobId: 'j1' }],
            JSON.parse('{"jobId":"j1","__proto__":{"admin":true}}'),
        ];
        for (const args of bad) {
            const response = await router.dispatch(event, 'jobs.cancel', args);
            expect(response.ok, JSON.stringify(args)).toBe(false);
            if (!response.ok) {
                expect(response.error.code).toBe('INVALID_ARGS');
                expect(response.error.message).toMatch(/^Invalid arguments for jobs\.cancel: /);
            }
        }
        expect(cancel).not.toHaveBeenCalled();
        // a command without arguments takes none
        expect((await router.dispatch(event, 'jobs.list', { anything: 1 })).ok).toBe(false);
        expect(list).not.toHaveBeenCalled();
    });

    it('hands the handler the parsed value, not the object the renderer sent', async () => {
        const { router } = makeRouter();
        let seen: unknown;
        router.handle('jobs.cancel', (args) => {
            seen = args;
        });
        const sent = { jobId: 'j1' };
        await router.dispatch(event, 'jobs.cancel', sent);
        expect(seen).toEqual(sent);
        expect(seen).not.toBe(sent);
    });

    it('passes an AppError on as its code and message only', async () => {
        const { router, logger } = makeRouter();
        const cause = new Error('EPERM: operation not permitted, open C:\\Users\\someone\\secret.txt');
        router.handle('jobs.cancel', () => {
            throw new AppError('IO', 'Could not save settings', { cause });
        });
        const response = await router.dispatch(event, 'jobs.cancel', { jobId: 'j1' });
        expect(response).toEqual({ ok: false, error: { code: 'IO', message: 'Could not save settings' } });
        expect(JSON.stringify(response)).not.toContain('secret.txt');
        expect(logger.error).not.toHaveBeenCalled();
    });

    it('maps any other throw or rejection to INTERNAL, logs it, and sends no stack, cause or extra fields', async () => {
        const { router, logger } = makeRouter();
        const thrown = Object.assign(new TypeError('boom'), { path: 'C:\\Users\\someone\\file', errno: -4058, cause: new Error('inner detail') });
        router.handle('jobs.cancel', () => {
            throw thrown;
        });
        router.handle('jobs.dismiss', () => Promise.reject('plain string'));
        const response = await router.dispatch(event, 'jobs.cancel', { jobId: 'j1' });
        expect(response).toEqual({ ok: false, error: { code: 'INTERNAL', message: 'boom' } });
        if (!response.ok) expect(Object.keys(response.error).sort()).toEqual(['code', 'message']);
        const wire = JSON.stringify(response);
        for (const internal of ['stack', 'ipc.test', 'inner detail', 'someone', 'errno', 'TypeError']) expect(wire, internal).not.toContain(internal);
        expect(logger.error).toHaveBeenCalledWith('command jobs.cancel failed', thrown);

        expect(await router.dispatch(event, 'jobs.dismiss', { jobId: 'j1' })).toEqual({ ok: false, error: { code: 'INTERNAL', message: 'plain string' } });
    });

    it('never rejects, whatever the checks themselves throw', async () => {
        const logger = fakeLogger();
        const router = new IpcRouter(
            logger,
            () => {
                throw new Error('frame gone');
            },
            () => null,
        );
        expect(await router.dispatch(event, 'jobs.list', undefined)).toEqual({ ok: false, error: { code: 'INTERNAL', message: 'frame gone' } });
    });

    it('attaches one handler to the invoke channel that goes through dispatch', async () => {
        const { router } = makeRouter();
        router.handle('jobs.list', () => []);
        const handle = vi.fn();
        router.attach({ handle } as never);
        expect(handle).toHaveBeenCalledTimes(1);
        const listener = handle.mock.calls[0]?.[1] as (e: IpcMainInvokeEvent, command: unknown, args: unknown) => Promise<unknown>;
        expect(await listener(event, 'jobs.list', undefined)).toEqual({ ok: true, value: [] });
        expect(await listener(event, '__proto__', undefined)).toMatchObject({ ok: false });
    });
});
