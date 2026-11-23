/**
 * Discord rich presence. The connection is injected (`PresenceConnection`) so the logic here does not
 * depend on Discord running; discord-client.ts provides the real one.
 */
import type { Logger } from '../core';
import type { Timers } from './updater';
import { realTimers } from './updater';

// Public application id (safe to ship; there is no secret in it). Same as the previous app.
export const DISCORD_CLIENT_ID = '1330098254653816842';
export const RETRY_MS = 2 * 60 * 1000;
const NEXUS_BASE_URL = 'https://www.nexusmods.com';
const MAX_NAME_LENGTH = 23;

export interface PresenceActivity {
    details: string;
    state?: string;
    startTimestamp: Date;
    largeImageKey: string;
    largeImageText: string;
    instance: boolean;
    buttons?: { label: string; url: string }[];
}

export interface PresenceConnection {
    setActivity(activity: PresenceActivity): Promise<void>;
    destroy(): Promise<void>;
}

/** Connects; rejects when Discord is not running. `onClose` fires if the connection drops later. */
export type PresenceConnector = (clientId: string, onClose: () => void) => Promise<PresenceConnection>;

export interface PresenceGame {
    name: string;
    nexusSlug: string | null;
    appNexusModId: number | null;
}

export function buildActivity(game: PresenceGame | null, startedAt: Date): PresenceActivity {
    const base = {
        startTimestamp: startedAt,
        largeImageKey: 'app-icon',
        largeImageText: 'Mod Hub: The ultimate mod manager for Unreal Engine games!',
        instance: true,
    };
    if (!game) return { ...base, details: 'Managing Mods' };
    const long = game.name.length > MAX_NAME_LENGTH;
    const activity: PresenceActivity = {
        ...base,
        details: long ? 'Managing Game Mods For:' : 'Managing Mods',
        state: long ? game.name.slice(0, 128) : `For: ${game.name}`,
    };
    if (game.nexusSlug && game.appNexusModId) {
        const url = `${NEXUS_BASE_URL}/${encodeURIComponent(game.nexusSlug)}/mods/${game.appNexusModId}`;
        activity.buttons = [{ label: 'Get The Mod Hub App', url }];
    }
    return activity;
}

export interface PresenceOptions {
    connect: PresenceConnector;
    /** Looks up the active game's display info; may throw (treated as "no game"). */
    resolveGame: () => Promise<PresenceGame | null>;
    logger: Logger;
    timers?: Timers;
    retryMs?: number;
    now?: () => Date;
}

export class DiscordPresence {
    private enabled = false;
    private connection: PresenceConnection | null = null;
    private connecting = false;
    private retryHandle: unknown = null;
    private readonly timers: Timers;
    private readonly startedAt: Date;
    /** Bumped on every disable so late connection results are discarded. */
    private generation = 0;

    constructor(private readonly options: PresenceOptions) {
        this.timers = options.timers ?? realTimers;
        this.startedAt = (options.now ?? (() => new Date()))();
    }

    get connected(): boolean {
        return this.connection !== null;
    }

    setEnabled(enabled: boolean): void {
        if (enabled === this.enabled) return;
        this.enabled = enabled;
        if (enabled) {
            void this.connect();
        } else {
            this.generation++;
            this.clearRetry();
            const connection = this.connection;
            this.connection = null;
            if (connection) {
                connection.destroy().catch(() => undefined);
                this.options.logger.info('discord presence disconnected');
            }
        }
    }

    /** Re-reads the active game and pushes the activity (call when the active game changes). */
    async refresh(): Promise<void> {
        const connection = this.connection;
        if (!connection) return;
        let game: PresenceGame | null = null;
        try {
            game = await this.options.resolveGame();
        } catch {
            game = null;
        }
        if (this.connection !== connection) return;
        try {
            await connection.setActivity(buildActivity(game, this.startedAt));
        } catch (error) {
            this.options.logger.debug('discord setActivity failed', error instanceof Error ? error.message : error);
        }
    }

    private clearRetry(): void {
        if (this.retryHandle !== null) this.timers.clearTimeout(this.retryHandle);
        this.retryHandle = null;
    }

    private scheduleRetry(): void {
        if (!this.enabled || this.retryHandle !== null) return;
        this.retryHandle = this.timers.setTimeout(() => {
            this.retryHandle = null;
            void this.connect();
        }, this.options.retryMs ?? RETRY_MS);
    }

    private async connect(): Promise<void> {
        if (!this.enabled || this.connection || this.connecting) return;
        this.connecting = true;
        const generation = this.generation;
        let connection: PresenceConnection | null = null;
        try {
            connection = await this.options.connect(DISCORD_CLIENT_ID, () => {
                if (this.connection !== connection) return;
                this.connection = null;
                this.options.logger.info('discord presence connection closed; will retry');
                this.scheduleRetry();
            });
        } catch {
            // Discord not running: retry quietly
            connection = null;
        } finally {
            this.connecting = false;
        }
        if (!connection) {
            if (generation === this.generation) this.scheduleRetry();
            return;
        }
        if (generation !== this.generation || !this.enabled) {
            connection.destroy().catch(() => undefined);
            return;
        }
        this.connection = connection;
        this.options.logger.info('discord presence connected');
        await this.refresh();
    }

    dispose(): void {
        this.setEnabled(false);
    }
}
