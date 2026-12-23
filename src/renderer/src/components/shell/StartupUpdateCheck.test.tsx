// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { Settings } from '@shared/types';
import { createQueryClient, queryKeys, useChecks } from '@/data';
import { DEFAULT_SETTINGS } from '@/lib/mock-data';
import { act, cleanup, render } from '@/test/render';
import { Toaster } from '@/components/ui/Toast';
import { StartupUpdateCheck } from './StartupUpdateCheck';

const game = { id: 'palworld.steam.game', gameKey: 'palworld', name: 'Palworld', valid: true, installedModCount: 3, modloaders: [] };
const loaderUpdate = { kind: 'ue4ss', part: null, name: 'UE4SS', installedVersion: 'v3.0.1', latestVersion: 'v3.0.2', state: 'update', needsNexusLink: false, nexusUrl: null, error: null };

let client: QueryClient;
let path = '';
/** The game `games.setActive` refuses (no longer managed), if any. */
let gone: string | null = null;

function Where() {
    path = useLocation().pathname;
    return null;
}

function start(checkGames: boolean, hasKey = true) {
    const invoke = vi.fn(async (command: string, args?: unknown) => {
        if (command === 'games.setActive' && (args as { gameId: string }).gameId === gone) throw new Error('That game is not managed');
        if (command === 'settings.get') return { ...DEFAULT_SETTINGS, activeGameId: game.id, updates: { auto: true, checkGames } };
        if (command === 'games.list') return [game];
        if (command === 'nexus.state') return { hasKey, account: null, rateLimits: null };
        if (command === 'modloader.checkUpdates') return [loaderUpdate];
        if (command === 'mods.checkUpdates') return [{ modKey: 'nexus:1' }];
        return null;
    });
    (window as unknown as { api: unknown }).api = {
        invoke: async (command: string, args: unknown) => {
            try {
                return { ok: true, value: await invoke(command, args as never) };
            } catch (error) {
                return { ok: false, error: { code: 'GAME_NOT_FOUND', message: (error as Error).message } };
            }
        },
        on: () => () => undefined,
        pathForFile: () => '',
    };
    client = createQueryClient();
    render(
        <QueryClientProvider client={client}>
            <MemoryRouter>
                <Where />
                <StartupUpdateCheck />
                <Toaster />
            </MemoryRouter>
        </QueryClientProvider>,
    );
    return invoke;
}

async function flush() {
    for (let i = 0; i < 10; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}

const pressShow = () => act(async () => [...document.body.querySelectorAll('button')].find((b) => b.textContent === 'Show')?.click());
const switchGame = (activeGameId: string) => act(async () => void client.setQueryData<Settings>(queryKeys.command('settings.get'), (s) => (s ? { ...s, activeGameId } : s)));

afterEach(() => {
    // The message stays until it is put away, and the toasts outlive the test's page.
    act(() => document.querySelectorAll<HTMLElement>('[data-toast]').forEach((card) => card.click()));
    cleanup();
    gone = null;
    useChecks.setState({ updates: {}, verify: {}, loaders: {}, openFor: null });
});

describe('StartupUpdateCheck', () => {
    it('checks the active game once and says how many updates are out', async () => {
        const invoke = start(true);
        await flush();
        expect(invoke).toHaveBeenCalledWith('modloader.checkUpdates', { gameId: game.id });
        expect(invoke).toHaveBeenCalledWith('mods.checkUpdates', { gameId: game.id });
        expect(document.body.textContent).toContain('2 updates for Palworld');
    });

    it('checks only the mod loaders without a Nexus key', async () => {
        const invoke = start(true, false);
        await flush();
        expect(invoke).not.toHaveBeenCalledWith('mods.checkUpdates', expect.anything());
        expect(document.body.textContent).toContain('1 update for Palworld');
    });

    it('does nothing while the option is off', async () => {
        const invoke = start(false);
        await flush();
        expect(invoke).not.toHaveBeenCalledWith('modloader.checkUpdates', expect.anything());
        expect(invoke).not.toHaveBeenCalledWith('mods.checkUpdates', expect.anything());
    });

    it('Show opens the Installed tab by name and asks for the game’s results', async () => {
        const invoke = start(true);
        await flush();
        await pressShow();
        await flush();
        // `/mods` alone opens Browse when no mods are installed: the dialog would never be shown.
        expect(path).toBe('/mods/installed');
        expect(useChecks.getState().openFor).toBe(game.id);
        expect(invoke).not.toHaveBeenCalledWith('games.setActive', expect.anything());
    });

    it('Show goes back to the game the message is about when another one is active by then', async () => {
        const invoke = start(true);
        await flush();
        await switchGame('other.steam.game');
        await pressShow();
        await flush();
        expect(invoke).toHaveBeenCalledWith('games.setActive', { gameId: game.id });
        expect(client.getQueryData<Settings>(queryKeys.command('settings.get'))?.activeGameId).toBe(game.id);
        expect(path).toBe('/mods/installed');
        expect(useChecks.getState().openFor).toBe(game.id);
    });

    it('Show asks for nothing when the game is no longer managed', async () => {
        start(true);
        await flush();
        gone = game.id;
        await switchGame('other.steam.game');
        await pressShow();
        await flush();
        expect(path).toBe('/');
        expect(useChecks.getState().openFor).toBeNull();
    });
});
