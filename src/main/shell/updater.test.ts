/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/shell/updater.test.ts
* 
* Tests for the auto-update state reducer and the UpdaterController.
* 
*/
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UpdaterState } from '@shared/types';
import { nullLogger } from '../base/logger';
import type { UpdaterAdapter, UpdaterEvent } from './updater';
import { CHECK_DELAY_MS, CHECK_INTERVAL_MS, INSTALL_EXIT_MS, UpdaterController, reduceUpdater } from './updater';

class FakeUpdater implements UpdaterAdapter {
    listener: ((event: UpdaterEvent) => void) | null = null;
    checks = 0;
    installs = 0;
    nextCheck: (() => void) | null = null;
    failWith: Error | null = null;
    failInstallWith: Error | null = null;
    onEvent(listener: (event: UpdaterEvent) => void): void {
        this.listener = listener;
    }
    async check(): Promise<void> {
        this.checks++;
        if (this.failWith) {
            this.send({ type: 'checking' });
            this.send({ type: 'error', message: this.failWith.message });
            throw this.failWith;
        }
        this.nextCheck?.();
    }
    quitAndInstall(): void {
        this.installs++;
        if (this.failInstallWith) throw this.failInstallWith;
    }
    send(event: UpdaterEvent): void {
        this.listener?.(event);
    }
}

function setup(enabled = true) {
    const fake = new FakeUpdater();
    const emitted: UpdaterState[] = [];
    const createAdapter = vi.fn(async () => fake);
    const controller = new UpdaterController({ currentVersion: '1.0.0', enabled, createAdapter, emit: (s) => emitted.push(s), logger: nullLogger });
    return { fake, emitted, controller, createAdapter };
}

const base: UpdaterState = { phase: 'idle', currentVersion: '1.0.0', availableVersion: null, progress: null, error: null };

describe('reduceUpdater', () => {
    it('walks through check → available → downloading → ready', () => {
        let s = reduceUpdater(base, { type: 'checking' });
        expect(s.phase).toBe('checking');
        s = reduceUpdater(s, { type: 'available', version: '1.1.0' });
        expect(s).toMatchObject({ phase: 'available', availableVersion: '1.1.0' });
        s = reduceUpdater(s, { type: 'progress', percent: 42.5 });
        expect(s).toMatchObject({ phase: 'downloading', progress: 0.425 });
        s = reduceUpdater(s, { type: 'downloaded', version: '1.1.0' });
        expect(s).toMatchObject({ phase: 'ready', progress: 1, availableVersion: '1.1.0' });
        // later background noise does not hide a ready update
        expect(reduceUpdater(s, { type: 'error', message: 'offline' })).toBe(s);
        expect(reduceUpdater(s, { type: 'checking' })).toBe(s);
        expect(reduceUpdater(s, { type: 'notAvailable' })).toBe(s);
    });

    it('handles up-to-date and errors', () => {
        expect(reduceUpdater(base, { type: 'notAvailable' }).phase).toBe('upToDate');
        const err = reduceUpdater(base, { type: 'error', message: `net::ERR_INTERNET_DISCONNECTED\n${'stack '.repeat(10)}` });
        expect(err).toMatchObject({ phase: 'error', error: 'net::ERR_INTERNET_DISCONNECTED' });
        expect(reduceUpdater(err, { type: 'checking' })).toMatchObject({ phase: 'checking', error: null });
    });

    it('never leaves disabled', () => {
        const disabled = { ...base, phase: 'disabled' as const };
        expect(reduceUpdater(disabled, { type: 'available', version: '2.0.0' })).toBe(disabled);
    });
});

describe('UpdaterController', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it('is disabled when not packaged and never creates the adapter', async () => {
        const { controller, createAdapter, emitted } = setup(false);
        expect(controller.getState().phase).toBe('disabled');
        controller.setAuto(true);
        await controller.check();
        await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS * 2);
        expect(createAdapter).not.toHaveBeenCalled();
        expect(emitted).toEqual([]);
        await expect(controller.install()).rejects.toThrow(/No update/);
    });

    it('checks ~3 s after start and then hourly while auto is on', async () => {
        const { controller, fake } = setup();
        fake.nextCheck = () => {
            fake.send({ type: 'checking' });
            fake.send({ type: 'notAvailable' });
        };
        controller.setAuto(true);
        await vi.advanceTimersByTimeAsync(CHECK_DELAY_MS - 1);
        expect(fake.checks).toBe(0);
        await vi.advanceTimersByTimeAsync(1);
        expect(fake.checks).toBe(1);
        expect(controller.getState().phase).toBe('upToDate');
        await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);
        expect(fake.checks).toBe(2);

        controller.setAuto(false);
        await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS * 3);
        expect(fake.checks).toBe(2);
    });

    it('emits state changes, throttles progress and installs when ready', async () => {
        const { controller, fake, emitted } = setup();
        fake.nextCheck = () => {
            fake.send({ type: 'checking' });
            fake.send({ type: 'available', version: '1.2.0' });
            fake.send({ type: 'progress', percent: 10.1 });
            fake.send({ type: 'progress', percent: 10.4 });
            fake.send({ type: 'progress', percent: 55 });
        };
        await controller.check();
        expect(emitted.map((s) => s.phase)).toEqual(['checking', 'available', 'downloading', 'downloading']);
        expect(emitted.at(-1)?.progress).toBe(0.55);

        // no new check while downloading
        await controller.check();
        expect(fake.checks).toBe(1);
        await expect(controller.install()).rejects.toThrow(/No update/);

        fake.send({ type: 'downloaded', version: '1.2.0' });
        expect(controller.getState()).toMatchObject({ phase: 'ready', availableVersion: '1.2.0' });
        await controller.install();
        expect(fake.installs).toBe(1);
    });

    it('starts the installer only after what must not be cut off is dealt with, and not at all when that says no', async () => {
        const fake = new FakeUpdater();
        let allow!: (go: boolean) => void;
        const beforeInstall = vi.fn(() => new Promise<boolean>((resolve) => (allow = resolve)));
        const controller = new UpdaterController({ currentVersion: '1.0.0', enabled: true, createAdapter: async () => fake, emit: () => undefined, beforeInstall, logger: nullLogger });
        await controller.check();
        fake.send({ type: 'downloaded', version: '1.2.0' });

        const refused = controller.install();
        await vi.advanceTimersByTimeAsync(0);
        // a second click while the question is open does not ask again
        await controller.install();
        expect(beforeInstall).toHaveBeenCalledTimes(1);
        expect(fake.installs).toBe(0);
        allow(false);
        await refused;
        expect(fake.installs).toBe(0);
        expect(controller.getState().phase).toBe('ready');

        const agreed = controller.install();
        await vi.advanceTimersByTimeAsync(0);
        expect(fake.installs).toBe(0);
        allow(true);
        await agreed;
        expect(beforeInstall).toHaveBeenCalledTimes(2);
        expect(fake.installs).toBe(1);
    });

    it('says so when the installer could not be started, and gives back what was put away for the exit', async () => {
        const fake = new FakeUpdater();
        const emitted: UpdaterState[] = [];
        const installFailed = vi.fn();
        const controller = new UpdaterController({ currentVersion: '1.0.0', enabled: true, createAdapter: async () => fake, emit: (s) => emitted.push(s), beforeInstall: async () => true, installFailed, logger: nullLogger });
        await controller.check();
        fake.send({ type: 'downloaded', version: '1.2.0' });
        fake.failInstallWith = new Error("No update filepath provided, can't quit and install");
        await controller.install();
        expect(installFailed).toHaveBeenCalledTimes(1);
        expect(controller.getState()).toMatchObject({ phase: 'error', error: expect.stringContaining('No update filepath provided') });
        expect(emitted.at(-1)?.phase).toBe('error');
        // nothing is left waiting for an exit that was never on its way
        await vi.advanceTimersByTimeAsync(INSTALL_EXIT_MS * 2);
        expect(installFailed).toHaveBeenCalledTimes(1);
        // the error state can be checked out of, which is how to try again
        fake.failInstallWith = null;
        fake.nextCheck = () => fake.send({ type: 'downloaded', version: '1.2.0' });
        await controller.check();
        expect(controller.getState().phase).toBe('ready');
    });

    it('treats an app still running a while after the installer was started as a failed install', async () => {
        const fake = new FakeUpdater();
        const installFailed = vi.fn();
        const controller = new UpdaterController({ currentVersion: '1.0.0', enabled: true, createAdapter: async () => fake, emit: () => undefined, beforeInstall: async () => true, installFailed, logger: nullLogger });
        await controller.check();
        fake.send({ type: 'downloaded', version: '1.2.0' });
        await controller.install();
        expect(fake.installs).toBe(1);
        await vi.advanceTimersByTimeAsync(INSTALL_EXIT_MS - 1);
        expect(installFailed).not.toHaveBeenCalled();
        expect(controller.getState().phase).toBe('ready');
        await vi.advanceTimersByTimeAsync(1);
        expect(installFailed).toHaveBeenCalledTimes(1);
        expect(controller.getState()).toMatchObject({ phase: 'error', error: expect.stringContaining('could not be installed') });
    });

    it('turns a rejected check into an error state once', async () => {
        const { controller, fake, emitted } = setup();
        fake.failWith = new Error('Cannot find latest.yml');
        await controller.check();
        expect(controller.getState()).toMatchObject({ phase: 'error', error: 'Cannot find latest.yml' });
        expect(emitted.filter((s) => s.phase === 'error')).toHaveLength(1);
    });

    it('reports adapter creation failures as an error', async () => {
        const emitted: UpdaterState[] = [];
        const controller = new UpdaterController({
            currentVersion: '1.0.0',
            enabled: true,
            createAdapter: () => Promise.reject(new Error('no app-update.yml')),
            emit: (s) => emitted.push(s),
            logger: nullLogger,
        });
        await controller.check();
        expect(controller.getState()).toMatchObject({ phase: 'error', error: 'no app-update.yml' });
    });
});
