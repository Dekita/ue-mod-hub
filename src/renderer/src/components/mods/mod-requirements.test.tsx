// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { ManagedGame } from '@shared/types';
import { createQueryClient } from '@/data';
import { ConfirmHost } from '@/components/ui';
import { act, cleanup, render } from '@/test/render';
import { NexusInstallButton } from './NexusInstallButton';
import { ModRequirements } from './ModRequirements';

const game = { id: 'palworld.steam.game', gameKey: 'palworld', name: 'Palworld', nexusSlug: 'palworld', valid: true, modloaders: [] } as unknown as ManagedGame;
const ctx = { game, hasKey: true, isPremium: true, nxmLinks: true, installed: new Map(), installedFiles: new Map(), cached: new Set<string>() };
const missing = { name: 'Pal Framework', notes: 'Install this first.', url: 'https://www.nexusmods.com/palworld/mods/30', nexus: { game: 'palworld', modId: 30 }, kind: 'mod', loader: null, installed: false };
const present = { name: 'RE-UE4SS', notes: '', url: null, nexus: null, kind: 'loader', loader: 'ue4ss', installed: true };

function setup(requirements: unknown[]) {
    const invoke = vi.fn(async (command: string, _args?: unknown) => {
        if (command === 'mods.requirements') return requirements;
        if (command === 'mods.installNexus') return { jobId: 'job-1' };
        return null;
    });
    (window as unknown as { api: unknown }).api = { invoke: async (command: string, args: unknown) => ({ ok: true, value: await invoke(command, args) }), on: () => () => undefined, pathForFile: () => '' };
    return invoke;
}

function show(ui: React.ReactNode) {
    render(
        <QueryClientProvider client={createQueryClient()}>
            <MemoryRouter>
                {ui}
                <ConfirmHost />
            </MemoryRouter>
        </QueryClientProvider>,
    );
}

async function flush() {
    for (let i = 0; i < 8; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}

const button = (label: string) => [...document.body.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith(label)) as HTMLButtonElement | undefined;

afterEach(cleanup);

describe('mod requirements', () => {
    it('lists them with their state, and a way to get a missing mod', async () => {
        setup([present, missing]);
        const opened: number[] = [];
        show(<ModRequirements gameId={game.id} modId={10} onOpenMod={(id) => opened.push(id)} />);
        await flush();
        expect(document.body.textContent).toContain('RE-UE4SS');
        expect(document.body.textContent).toContain('Not installed');
        await act(async () => button('View')?.click());
        expect(opened).toEqual([30]);
    });

    it('asks before installing a mod whose requirements are missing, and installs on "Install Anyway"', async () => {
        const invoke = setup([missing]);
        show(<NexusInstallButton ctx={ctx} modId={10} fileId={100} />);
        await flush();
        await act(async () => button('Install')?.click());
        await flush();
        expect(document.body.textContent).toContain('needs other mods');
        expect(invoke).not.toHaveBeenCalledWith('mods.installNexus', expect.anything());
        await act(async () => button('Install Anyway')?.click());
        await flush();
        expect(invoke).toHaveBeenCalledWith('mods.installNexus', { gameId: game.id, modId: 10, fileId: 100 });
    });

    it('installs straight away when nothing is missing', async () => {
        const invoke = setup([present]);
        show(<NexusInstallButton ctx={ctx} modId={10} fileId={100} />);
        await flush();
        await act(async () => button('Install')?.click());
        await flush();
        expect(document.body.textContent).not.toContain('needs other mods');
        expect(invoke).toHaveBeenCalledWith('mods.installNexus', { gameId: game.id, modId: 10, fileId: 100 });
    });
});
