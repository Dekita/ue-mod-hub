/**
 * Auto-update state machine. Electron-free: electron-updater sits behind `UpdaterAdapter`
 * (see updater-adapter.ts), so this is testable with a fake.
 */
import { AppError } from '@shared/errors';
import type { UpdaterState } from '@shared/types';
import type { Logger } from '../core';

export type UpdaterEvent =
    | { type: 'checking' }
    | { type: 'available'; version: string | null }
    | { type: 'notAvailable' }
    | { type: 'progress'; percent: number }
    | { type: 'downloaded'; version: string | null }
    | { type: 'error'; message: string };

export interface UpdaterAdapter {
    onEvent(listener: (event: UpdaterEvent) => void): void;
    /** Starts a check (and download when one is available). May reject; errors also arrive as events. */
    check(): Promise<void>;
    quitAndInstall(): void;
}

export interface Timers {
    setTimeout(fn: () => void, ms: number): unknown;
    clearTimeout(handle: unknown): void;
    setInterval(fn: () => void, ms: number): unknown;
    clearInterval(handle: unknown): void;
}

export const realTimers: Timers = {
    setTimeout: (fn, ms) => {
        const handle = setTimeout(fn, ms);
        handle.unref?.();
        return handle;
    },
    clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
    setInterval: (fn, ms) => {
        const handle = setInterval(fn, ms);
        handle.unref?.();
        return handle;
    },
    clearInterval: (handle) => clearInterval(handle as NodeJS.Timeout),
};

const MAX_ERROR_LENGTH = 300;

function shortError(message: string): string {
    const firstLine = message.split(/\r?\n/)[0] ?? message;
    return firstLine.length > MAX_ERROR_LENGTH ? `${firstLine.slice(0, MAX_ERROR_LENGTH)}…` : firstLine;
}

/** Pure transition function. */
export function reduceUpdater(state: UpdaterState, event: UpdaterEvent): UpdaterState {
    if (state.phase === 'disabled') return state;
    switch (event.type) {
        case 'checking':
            if (state.phase === 'downloading' || state.phase === 'ready') return state;
            return { ...state, phase: 'checking', error: null, progress: null };
        case 'available':
            return { ...state, phase: 'available', availableVersion: event.version ?? state.availableVersion, error: null, progress: null };
        case 'notAvailable':
            if (state.phase === 'ready') return state;
            return { ...state, phase: 'upToDate', availableVersion: null, error: null, progress: null };
        case 'progress': {
            if (state.phase === 'ready') return state;
            const fraction = Number.isFinite(event.percent) ? Math.min(1, Math.max(0, event.percent / 100)) : null;
            return { ...state, phase: 'downloading', progress: fraction, error: null };
        }
        case 'downloaded':
            return { ...state, phase: 'ready', availableVersion: event.version ?? state.availableVersion, progress: 1, error: null };
        case 'error':
            // a failed background re-check must not hide an update that is already downloaded
            if (state.phase === 'ready') return state;
            return { ...state, phase: 'error', progress: null, error: shortError(event.message) };
    }
}

export const CHECK_DELAY_MS = 3_000;
export const CHECK_INTERVAL_MS = 60 * 60 * 1000;

export interface UpdaterControllerOptions {
    currentVersion: string;
    /** False when not packaged: phase stays 'disabled' and the adapter is never created. */
    enabled: boolean;
    createAdapter: () => Promise<UpdaterAdapter>;
    emit: (state: UpdaterState) => void;
    logger: Logger;
    timers?: Timers;
}

export class UpdaterController {
    private state: UpdaterState;
    private adapter: Promise<UpdaterAdapter> | null = null;
    private readonly timers: Timers;
    private delayHandle: unknown = null;
    private intervalHandle: unknown = null;
    private lastEmittedPercent = -1;

    constructor(private readonly options: UpdaterControllerOptions) {
        this.timers = options.timers ?? realTimers;
        this.state = {
            phase: options.enabled ? 'idle' : 'disabled',
            currentVersion: options.currentVersion,
            availableVersion: null,
            progress: null,
            error: null,
        };
    }

    getState(): UpdaterState {
        return { ...this.state };
    }

    private getAdapter(): Promise<UpdaterAdapter> {
        this.adapter ??= this.options.createAdapter().then((adapter) => {
            adapter.onEvent((event) => this.apply(event));
            return adapter;
        });
        return this.adapter;
    }

    private apply(event: UpdaterEvent): void {
        const next = reduceUpdater(this.state, event);
        if (next === this.state) return;
        const previous = this.state;
        this.state = next;
        if (event.type === 'error') this.options.logger.warn(`update error: ${next.error ?? event.message}`);
        if (next.phase !== previous.phase) this.options.logger.info(`updater: ${previous.phase} -> ${next.phase}`);
        if (next.phase === 'downloading') {
            // throttle progress: emit only when the whole percentage changes
            const percent = Math.floor((next.progress ?? 0) * 100);
            if (previous.phase === 'downloading' && percent === this.lastEmittedPercent) return;
            this.lastEmittedPercent = percent;
        } else {
            this.lastEmittedPercent = -1;
        }
        this.options.emit(this.getState());
    }

    /** Checks now. No-op when disabled, or while a download is running / ready to install. */
    async check(): Promise<void> {
        if (this.state.phase === 'disabled' || this.state.phase === 'downloading' || this.state.phase === 'ready' || this.state.phase === 'checking') {
            return;
        }
        try {
            const adapter = await this.getAdapter();
            await adapter.check();
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            if (this.state.phase !== 'error') this.apply({ type: 'error', message });
        }
    }

    install(): void {
        if (this.state.phase !== 'ready' || !this.adapter) throw new AppError('UNSUPPORTED', 'No update is ready to install');
        void this.adapter.then((adapter) => adapter.quitAndInstall());
    }

    /** Turns automatic checking (first after ~3 s, then hourly) on or off. */
    setAuto(auto: boolean): void {
        if (this.state.phase === 'disabled') return;
        if (auto && this.intervalHandle === null) {
            this.delayHandle = this.timers.setTimeout(() => {
                this.delayHandle = null;
                void this.check();
            }, CHECK_DELAY_MS);
            this.intervalHandle = this.timers.setInterval(() => void this.check(), CHECK_INTERVAL_MS);
        } else if (!auto) {
            this.stop();
        }
    }

    stop(): void {
        if (this.delayHandle !== null) this.timers.clearTimeout(this.delayHandle);
        if (this.intervalHandle !== null) this.timers.clearInterval(this.intervalHandle);
        this.delayHandle = null;
        this.intervalHandle = null;
    }
}
