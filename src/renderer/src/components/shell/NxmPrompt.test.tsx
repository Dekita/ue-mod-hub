// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import type { ManagedGame, NxmRequest } from '@shared/types';
import { createQueryClient, useNxmStore } from '@/data';
import { act, cleanup, render } from '@/test/render';
import { NxmPrompt } from './NxmPrompt';

const game: ManagedGame = {
    id: 'stellar-blade.steam.game',
    gameKey: 'stellar-blade',
    platform: 'steam',
    variant: 'game',
    name: 'Stellar Blade',
    nexusSlug: 'stellarblade',
    custom: false,
    path: 'D:\\Games\\StellarBlade',
    valid: true,
    modloaders: [
        { kind: 'ue4ss', state: 'notInstalled', required: false, installedVersion: null, installedFrom: null, external: false, needsNexusLink: false, nexusUrl: null },
        { kind: 'dna', state: 'installed', required: false, installedVersion: '1.1.0', installedFrom: 'github', external: false, needsNexusLink: true, nexusUrl: 'https://www.nexusmods.com/site/mods/1204' },
    ],
    installedModCount: 0,
    enabledModCount: 0,
};

const request = (overrides: Partial<NxmRequest> = {}): NxmRequest => ({
    token: 'nxm-1',
    gameSlug: 'site',
    modId: 1204,
    fileId: 12047,
    gameId: game.id,
    modloaderKind: 'dna',
    receivedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
});

const invoke = vi.fn(async (command: string, _args?: unknown) => {
    if (command === 'games.list') return [game];
    if (command === 'modloader.install') return { jobId: 'job-9' };
    return null;
});

beforeEach(() => {
    invoke.mockClear();
    const bridge = async (command: string, args?: unknown) => ({ ok: true, value: await invoke(command, args as never) });
    (window as unknown as { api: unknown }).api = { invoke: bridge, on: () => () => undefined, pathForFile: () => '' };
});
afterEach(() => {
    cleanup();
    useNxmStore.setState({ queue: [] });
});

async function flush() {
    for (let i = 0; i < 5; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}

function show(req: NxmRequest) {
    useNxmStore.setState({ queue: [req] });
    render(
        <QueryClientProvider client={createQueryClient()}>
            <NxmPrompt />
        </QueryClientProvider>,
    );
}

const blocks = () => [...document.body.querySelectorAll('button')].map((b) => b.querySelector('.umh-blk-title')?.textContent?.trim()).filter(Boolean);
const block = (label: string) => [...document.body.querySelectorAll('button')].find((b) => b.querySelector('.umh-blk-title')?.textContent?.trim() === label) as HTMLButtonElement;

describe('NxmPrompt for mod loaders', () => {
    it('asks before installing the loader into the game, then installs with the token', async () => {
        show(request());
        await flush();
        const body = document.body.textContent ?? '';
        expect(body).toContain('Install the DNA mod loader for Stellar Blade?');
        expect(body).toContain('File #12047');
        expect(body).toContain('DNA now');
        expect(body).toContain('1.1.0');
        expect(body).toContain('version.dll');
        // Nothing happens on its own.
        expect(invoke).not.toHaveBeenCalledWith('modloader.install', expect.anything());
        await act(async () => block('Install DNA').click());
        await flush();
        expect(invoke).toHaveBeenCalledWith('modloader.install', { gameId: game.id, kind: 'dna', nxmToken: 'nxm-1' });
    });

    it('dismisses the link on cancel', async () => {
        show(request());
        await flush();
        await act(async () => block('Don’t install').click());
        await flush();
        expect(invoke).toHaveBeenCalledWith('nxm.dismiss', { token: 'nxm-1' });
        expect(invoke).not.toHaveBeenCalledWith('modloader.install', expect.anything());
    });

    it('only offers Dismiss when no managed game supports the loader', async () => {
        show(request({ gameId: null }));
        await flush();
        expect(document.body.textContent).toContain('None of your games can use the DNA mod loader.');
        expect(blocks()).toEqual(['Don’t install']);
    });
});
