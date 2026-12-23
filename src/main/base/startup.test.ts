/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/base/startup.test.ts
*
* Tests for the start-up guard: a failed start is reported and ends the process.
*
*/
import { describe, expect, it, vi } from 'vitest';
import { runStartup, startupFailureMessage } from './startup';

const deps = (over: { log?: () => void; showError?: () => void } = {}) => ({
    log: vi.fn(over.log),
    showError: vi.fn<(title: string, message: string) => void>(over.showError),
    exit: vi.fn(),
    appName: 'UE Mod Hub',
    logFile: 'C:\\data\\app.log',
});

describe('runStartup', () => {
    it('does nothing more when the start succeeds', async () => {
        const d = deps();
        await runStartup(() => undefined, () => d);
        expect(d.exit).not.toHaveBeenCalled();
        expect(d.showError).not.toHaveBeenCalled();
    });

    it('logs, tells the user and exits when the start throws or rejects', async () => {
        for (const start of [() => { throw new Error('settings broke'); }, async () => { throw new Error('settings broke'); }]) {
            const d = deps();
            await runStartup(start, () => d);
            expect(d.log).toHaveBeenCalledWith(expect.objectContaining({ message: 'settings broke' }));
            expect(d.showError).toHaveBeenCalledWith('UE Mod Hub could not start', expect.stringContaining('settings broke'));
            expect(d.showError.mock.calls[0]?.[1]).toContain('C:\\data\\app.log');
            expect(d.exit).toHaveBeenCalledWith(1);
        }
    });

    it('still exits when logging or the error box fail', async () => {
        const d = deps({
            log: () => {
                throw new Error('no log');
            },
            showError: () => {
                throw new Error('no display');
            },
        });
        await runStartup(() => {
            throw new Error('boom');
        }, () => d);
        expect(d.exit).toHaveBeenCalledWith(1);
    });

    it('leaves the log file out of the message when there is none yet', () => {
        expect(startupFailureMessage(new Error('x'), null)).toBe('x');
        expect(startupFailureMessage('plain', null)).toBe('plain');
    });
});
