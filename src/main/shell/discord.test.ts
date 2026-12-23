/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/shell/discord.test.ts
* 
* Tests for building Discord activities and the DiscordPresence connection logic.
* 
*/
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nullLogger } from '../base/logger';
import type { PresenceActivity, PresenceConnection, PresenceConnector, PresenceGame } from './discord';
import { DISCORD_CLIENT_ID, DiscordPresence, buildActivity } from './discord';

const started = new Date('2026-01-01T00:00:00Z');

describe('buildActivity', () => {
    it('matches the legacy texts and links the app page on Nexus', () => {
        const a = buildActivity({ name: 'Palworld', nexusSlug: 'palworld', appNexusModId: 2017 }, started);
        expect(a).toMatchObject({ details: 'Managing Mods', state: 'For: Palworld', largeImageKey: 'app-icon', instance: true });
        expect(a.buttons).toEqual([{ label: 'Get The Mod Hub App', url: 'https://www.nexusmods.com/palworld/mods/2017' }]);
        const long = buildActivity({ name: 'Final Fantasy VII Rebirth Deluxe', nexusSlug: 'x', appNexusModId: null }, started);
        expect(long).toMatchObject({ details: 'Managing Game Mods For:', state: 'Final Fantasy VII Rebirth Deluxe' });
        expect(long.buttons).toBeUndefined();
        expect(buildActivity(null, started)).toMatchObject({ details: 'Managing Mods' });
    });
});

describe('DiscordPresence', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    function setup(game: PresenceGame | null = null) {
        const activities: PresenceActivity[] = [];
        const destroyed: number[] = [];
        let available = false;
        let onClose: (() => void) | null = null;
        let id = 0;
        const connect = vi.fn<PresenceConnector>(async (clientId, close) => {
            expect(clientId).toBe(DISCORD_CLIENT_ID);
            if (!available) throw new Error('Could not connect');
            onClose = close;
            const mine = ++id;
            const connection: PresenceConnection = {
                setActivity: async (a) => {
                    activities.push(a);
                },
                destroy: async () => {
                    destroyed.push(mine);
                },
            };
            return connection;
        });
        const resolveGame = vi.fn(async () => game);
        const presence = new DiscordPresence({ connect, resolveGame, logger: nullLogger, retryMs: 1000, now: () => started });
        return {
            presence,
            connect,
            activities,
            destroyed,
            setAvailable: (v: boolean) => (available = v),
            drop: () => onClose?.(),
        };
    }

    it('does nothing until enabled, and retries quietly while Discord is not running', async () => {
        const t = setup({ name: 'Palworld', nexusSlug: 'palworld', appNexusModId: 2017 });
        await vi.advanceTimersByTimeAsync(5000);
        expect(t.connect).not.toHaveBeenCalled();

        t.presence.setEnabled(true);
        await vi.advanceTimersByTimeAsync(0);
        expect(t.connect).toHaveBeenCalledTimes(1);
        expect(t.presence.connected).toBe(false);

        t.setAvailable(true);
        await vi.advanceTimersByTimeAsync(1000);
        expect(t.connect).toHaveBeenCalledTimes(2);
        expect(t.presence.connected).toBe(true);
        expect(t.activities.at(-1)?.state).toBe('For: Palworld');
    });

    it('disconnects when disabled and stops retrying', async () => {
        const t = setup();
        t.setAvailable(true);
        t.presence.setEnabled(true);
        await vi.advanceTimersByTimeAsync(0);
        expect(t.presence.connected).toBe(true);
        t.presence.setEnabled(false);
        await vi.advanceTimersByTimeAsync(0);
        expect(t.presence.connected).toBe(false);
        expect(t.destroyed).toEqual([1]);
        await vi.advanceTimersByTimeAsync(10_000);
        expect(t.connect).toHaveBeenCalledTimes(1);
    });

    it('stays connected when toggled off and on while connecting', async () => {
        const t = setup();
        t.setAvailable(true);
        t.presence.setEnabled(true);
        t.presence.setEnabled(false);
        t.presence.setEnabled(true);
        await vi.advanceTimersByTimeAsync(0);
        // The first attempt's connection belonged to the disabled period and is dropped; a new one is made.
        expect(t.destroyed).toEqual([1]);
        expect(t.connect).toHaveBeenCalledTimes(2);
        expect(t.presence.connected).toBe(true);
    });

    it('keeps retrying when toggled off and on while a failing attempt runs', async () => {
        const t = setup();
        t.presence.setEnabled(true);
        t.presence.setEnabled(false);
        t.presence.setEnabled(true);
        await vi.advanceTimersByTimeAsync(0);
        t.setAvailable(true);
        await vi.advanceTimersByTimeAsync(1000);
        expect(t.presence.connected).toBe(true);
    });

    it('reconnects after the connection drops', async () => {
        const t = setup();
        t.setAvailable(true);
        t.presence.setEnabled(true);
        await vi.advanceTimersByTimeAsync(0);
        t.drop();
        expect(t.presence.connected).toBe(false);
        await vi.advanceTimersByTimeAsync(1000);
        expect(t.connect).toHaveBeenCalledTimes(2);
        expect(t.presence.connected).toBe(true);
    });

    it('tolerates the game lookup throwing', async () => {
        const t = setup();
        const presence = new DiscordPresence({
            connect: t.connect,
            resolveGame: () => Promise.reject(new Error('games not ready')),
            logger: nullLogger,
            now: () => started,
        });
        t.setAvailable(true);
        presence.setEnabled(true);
        await vi.advanceTimersByTimeAsync(0);
        expect(t.activities.at(-1)?.details).toBe('Managing Mods');
        presence.dispose();
    });
});
