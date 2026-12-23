/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/play/PlayPage.test.tsx
*
* Tests for the Play page's update count: it checks Nexus on its own only with "check for updates
* when the app starts" on, and otherwise shows the answer of a check the user ran.
*
*/
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import type { InstalledMod, ManagedGame, ModUpdate } from '@shared/types';
import { createQueryClient, queryKeys } from '@/data';
import { DEFAULT_SETTINGS } from '@/lib/mock-data';
import { act, cleanup, render } from '@/test/render';
import { useUpdateCount } from './PlayPage';

const game = { id: 'palworld.steam.game', gameKey: 'palworld', name: 'Palworld', nexusSlug: 'palworld', valid: true, installedModCount: 2, modloaders: [] } as unknown as ManagedGame;
const mod = (id: number, fileId: number): InstalledMod => ({
    key: `nexus:${id}`, source: 'nexus', name: `Mod ${id}`, version: '1.0', enabled: true, target: 'pakMods', nexus: { modId: id, fileId },
    archiveName: 'a.zip', archiveAvailable: true, installedAt: '2025-01-01T00:00:00Z', fileCount: 1, gameBuild: null, files: [], pictureUrl: null, summary: null,
});
const update = (id: number, from: number, to: number): ModUpdate => ({ modKey: `nexus:${id}`, name: `Mod ${id}`, modId: id, installedVersion: '1.0', installedFileId: from, latestVersion: '2.0', latestFileId: to, latestFileName: 'Main File' });

let client: QueryClient;

function start(checkGames: boolean, hasKey = true) {
    const invoke = vi.fn(async (command: string, _args?: unknown) => {
        if (command === 'settings.get') return { ...DEFAULT_SETTINGS, activeGameId: game.id, updates: { auto: true, checkGames } };
        if (command === 'nexus.state') return { hasKey, account: null, rateLimits: null };
        if (command === 'mods.checkUpdates') return [update(1, 10, 11)];
        // Mod 2 was updated since the check below was kept.
        if (command === 'mods.list') return [mod(1, 10), mod(2, 21)];
        return null;
    });
    (window as unknown as { api: unknown }).api = { invoke: async (command: string, args: unknown) => ({ ok: true, value: await invoke(command, args as never) }), on: () => () => undefined, pathForFile: () => '' };
    client = createQueryClient();
    function Probe() {
        const count = useUpdateCount(game);
        return <output>{count === null ? 'unknown' : String(count)}</output>;
    }
    render(
        <QueryClientProvider client={client}>
            <Probe />
        </QueryClientProvider>,
    );
    return invoke;
}

const shown = () => document.body.querySelector('output')?.textContent;
async function flush() {
    for (let i = 0; i < 10; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}

afterEach(cleanup);

describe('Play page update count', () => {
    it('does not check for mod updates on its own while the option is off', async () => {
        const invoke = start(false);
        await flush();
        expect(invoke).not.toHaveBeenCalledWith('mods.checkUpdates', expect.anything());
        expect(shown()).toBe('unknown');
    });

    it('checks on its own with the option on', async () => {
        const invoke = start(true);
        await flush();
        expect(invoke).toHaveBeenCalledWith('mods.checkUpdates', { gameId: game.id });
        expect(shown()).toBe('1');
    });

    it('never checks without a Nexus key', async () => {
        const invoke = start(true, false);
        await flush();
        expect(invoke).not.toHaveBeenCalledWith('mods.checkUpdates', expect.anything());
        expect(shown()).toBe('unknown');
    });

    it('shows a check the user ran, counting only the updates that still apply, without checking again', async () => {
        const invoke = start(false);
        await flush();
        // Check for Updates on the Mods page answered with two updates; mod 2 has been updated since.
        await act(async () => void client.setQueryData(queryKeys.command('mods.checkUpdates', { gameId: game.id }), [update(1, 10, 11), update(2, 20, 21)]));
        await flush();
        expect(shown()).toBe('1');
        expect(invoke).not.toHaveBeenCalledWith('mods.checkUpdates', expect.anything());
    });
});
