/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/mods/InstalledView.test.tsx
*
* Tests for the Installed tab's compact controls: one action row without subtitles, the dismissable
* game-update notice, and the status filter as a dropdown beside sort.
*
*/
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import type { InstalledMod, ManagedGame } from '@shared/types';
import { createQueryClient, useDismissedBuild } from '@/data';
import { act, cleanup, render } from '@/test/render';
import { InstalledView } from './InstalledView';

const game: ManagedGame = {
    id: 'palworld.steam.game',
    gameKey: 'palworld',
    platform: 'steam',
    variant: 'game',
    name: 'Palworld',
    nexusSlug: 'palworld',
    custom: false,
    path: 'C:\\Games\\Palworld',
    valid: true,
    modloaders: [],
    installedModCount: 2,
    enabledModCount: 2,
    buildId: '200',
};

const mod = (id: number, name: string, gameBuild: string): InstalledMod => ({
    key: `nexus:${id}`, source: 'nexus', name, version: '1.0', enabled: true, target: 'pakMods', nexus: { modId: id, fileId: id * 10 },
    archiveName: 'a.zip', archiveAvailable: true, installedAt: '2025-01-01T00:00:00Z', fileCount: 1, gameBuild, files: [], pictureUrl: null, summary: null,
});
const mods = [mod(1, 'Alpha', '100'), mod(2, 'Beta', '200')];

beforeEach(() => {
    const bridge = async (command: string) => ({ ok: true, value: command === 'mods.list' ? mods : null });
    (window as unknown as { api: unknown }).api = { invoke: bridge, on: () => () => undefined, pathForFile: () => '' };
    useDismissedBuild.setState({ dismissed: {} });
    try {
        localStorage.clear();
    } catch {
        // no storage in this environment
    }
});
afterEach(cleanup);

async function flush() {
    for (let i = 0; i < 5; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}

function wrap(ui: ReactNode) {
    return (
        <QueryClientProvider client={createQueryClient()}>
            <MemoryRouter>{ui}</MemoryRouter>
        </QueryClientProvider>
    );
}

const ctx = { game, hasKey: true, isPremium: false, nxmLinks: true, installed: new Map(), installedFiles: new Map(), cached: new Set<string>() };

function renderView() {
    render(wrap(<InstalledView game={game} ctx={ctx} onOpenDetails={() => undefined} onInstallFile={() => undefined} onBrowse={() => undefined} picking={false} />));
}

const button = (label: RegExp) => [...document.body.querySelectorAll('button')].find((b) => label.test(b.textContent ?? '') || label.test(b.getAttribute('aria-label') ?? ''));

describe('InstalledView controls', () => {
    it('shows the actions as single-line blocks and the filter as a dropdown, not a tab strip', async () => {
        renderView();
        await flush();
        for (const label of [/^Check for Updates$/, /^Switch All On$/, /^Switch All Off$/, /^Open Game Folder$/]) {
            const found = button(label);
            expect(found, String(label)).toBeDefined();
            expect(found?.querySelector('.umh-blk-sub')).toBeNull();
        }
        expect(document.body.querySelector('[role="tablist"]')).toBeNull();
        const comboboxes = [...document.body.querySelectorAll('[role="combobox"]')].map((c) => c.getAttribute('aria-label'));
        expect(comboboxes).toEqual(['Show', 'Sort by']);
        expect(document.body.textContent).toContain('All · 2');
    });

    it('shows the game-update notice on one line and remembers its dismissal for this build', async () => {
        renderView();
        await flush();
        const notice = () => document.body.querySelector('[data-testid="game-updated"]');
        expect(notice()?.textContent).toContain('Palworld updated since 1 enabled mod was installed.');
        await act(async () => button(/Dismiss the game update notice/)?.click());
        expect(notice()).toBeNull();
        expect(useDismissedBuild.getState().dismissed[game.id]).toBe('200');
        cleanup();

        // Still dismissed when the tab is opened again; a newer build brings it back.
        renderView();
        await flush();
        expect(notice()).toBeNull();
        cleanup();
        useDismissedBuild.setState({ dismissed: { [game.id]: '150' } });
        renderView();
        await flush();
        expect(notice()).not.toBeNull();
    });

    it('names each mod switch for its mod and leaves on/off to aria-checked', async () => {
        renderView();
        await flush();
        const switches = [...document.body.querySelectorAll('[role="switch"]')];
        expect(switches.map((s) => s.getAttribute('aria-label'))).toEqual(['Alpha', 'Beta']);
        expect(switches.map((s) => s.getAttribute('aria-checked'))).toEqual(['true', 'true']);
    });

    it('keeps the whole notice in the page for screen readers, with no native title tooltip', async () => {
        renderView();
        await flush();
        const text = document.body.querySelector('[data-testid="game-updated"] p');
        expect(text?.textContent).toBe('Palworld updated since 1 enabled mod was installed. Check for Updates finds a newer version.');
        expect(text?.hasAttribute('title')).toBe(false);
        // Not clipped here (jsdom has no layout): no extra tab stop.
        expect(text?.hasAttribute('tabindex')).toBe(false);
    });
});
