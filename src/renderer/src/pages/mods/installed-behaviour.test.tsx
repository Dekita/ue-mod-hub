/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/mods/installed-behaviour.test.tsx
*
* Tests that the Installed tab's checks run only when asked, that a mod's switch keeps the chosen value
* until the reloaded list has it, and that the collections dialog tells a failed load from an empty one.
*
*/
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import type { InstalledMod, ManagedGame } from '@shared/types';
import { InstalledSwitch } from '@/components/mods/ManageInstalled';
import { createQueryClient, queryKeys, useChecks, useCommandQuery } from '@/data';
import { act, cleanup, render } from '@/test/render';
import { InstalledView } from './InstalledView';
import { CollectionsDialog } from './CollectionsDialog';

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
    installedModCount: 1,
    enabledModCount: 1,
    buildId: '200',
};
const mod: InstalledMod = {
    key: 'nexus:1', source: 'nexus', name: 'Alpha', version: '1.0', enabled: true, target: 'pakMods', nexus: { modId: 1, fileId: 10 },
    archiveName: 'a.zip', archiveAvailable: true, installedAt: '2025-01-01T00:00:00Z', fileCount: 1, gameBuild: '200', files: [], pictureUrl: null, summary: null,
};
const ctx = { game, hasKey: true, isPremium: false, nxmLinks: true, installed: new Map(), installedFiles: new Map(), cached: new Set<string>() };

type Answer = { ok: true; value: unknown } | { ok: false; error: { code: string; message: string } };
let asked: string[];
let answer: (command: string) => Answer | Promise<Answer>;
let client: QueryClient;

beforeEach(() => {
    asked = [];
    answer = (command) => ({ ok: true, value: command === 'mods.list' ? [mod] : command === 'jobs.list' ? [] : null });
    (window as unknown as { api: unknown }).api = {
        invoke: async (command: string) => {
            asked.push(command);
            return answer(command);
        },
        on: () => () => undefined,
        pathForFile: () => '',
    };
    client = createQueryClient();
    useChecks.setState({ updates: {}, verify: {}, loaders: {}, openFor: null });
});
afterEach(cleanup);

const flush = async () => {
    for (let i = 0; i < 6; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
};
const wrap = (ui: ReactNode) => (
    <QueryClientProvider client={client}>
        <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
);
const count = (command: string) => asked.filter((c) => c === command).length;

describe('Installed tab checks', () => {
    const view = () => wrap(<InstalledView game={game} ctx={ctx} onOpenDetails={() => undefined} onInstallFile={() => undefined} onBrowse={() => undefined} picking={false} />);
    const CHECKS = ['mods.verify', 'modloader.checkUpdates', 'mods.checkUpdates'];

    it('runs nothing until asked, and not again when the tab is opened again', async () => {
        render(view());
        await flush();
        expect(CHECKS.map(count)).toEqual([0, 0, 0]);

        const check = [...document.body.querySelectorAll('button')].find((b) => b.textContent === 'Check for Updates');
        await act(async () => check?.click());
        await flush();
        expect(CHECKS.map(count)).toEqual([1, 1, 1]);

        // Another tab and back, with the results gone stale meanwhile (a mod was switched off, a repair ran).
        cleanup();
        await act(async () => void client.invalidateQueries({ queryKey: queryKeys.all('mods.verify'), refetchType: 'none' }));
        await act(async () => void client.invalidateQueries({ queryKey: queryKeys.all('modloader.checkUpdates'), refetchType: 'none' }));
        await act(async () => void client.invalidateQueries({ queryKey: queryKeys.all('mods.checkUpdates'), refetchType: 'none' }));
        render(view());
        await flush();
        expect(CHECKS.map(count)).toEqual([1, 1, 1]);
    });

    describe('asked for by the startup check’s message', () => {
        const dialog = () => document.body.querySelector('[role="dialog"]');
        const startupAnswers = () => {
            // The Mods page has the list by the time the tab shows.
            client.setQueryData(queryKeys.command('mods.list', { gameId: game.id }), [mod]);
            client.setQueryData(queryKeys.command('mods.checkUpdates', { gameId: game.id }), []);
            client.setQueryData(queryKeys.command('modloader.checkUpdates', { gameId: game.id }), []);
            // The startup check marks its mod answer as the one the tab shows.
            useChecks.setState({ updates: { [game.id]: true } });
        };

        it('shows the answers the startup check just got instead of asking again', async () => {
            startupAnswers();
            useChecks.setState({ openFor: game.id });
            render(view());
            await flush();
            expect(dialog()).not.toBeNull();
            expect(useChecks.getState().openFor).toBeNull();
            expect(CHECKS.map(count)).toEqual([1, 0, 0]);
        });

        it('asks again when the mods changed since the answer', async () => {
            startupAnswers();
            await act(async () => void client.invalidateQueries({ queryKey: queryKeys.all('mods.checkUpdates'), refetchType: 'none' }));
            useChecks.setState({ openFor: game.id });
            render(view());
            await flush();
            expect(count('mods.checkUpdates')).toBe(1);
        });

        it('opens with no mods installed', async () => {
            answer = (command) => ({ ok: true, value: command === 'mods.list' || command === 'jobs.list' ? [] : null });
            useChecks.setState({ openFor: game.id });
            render(view());
            await flush();
            expect(document.body.textContent).toContain('No mods installed');
            expect(dialog()).not.toBeNull();
            expect(count('modloader.checkUpdates')).toBe(1);
            expect(useChecks.getState().openFor).toBeNull();
        });

        it('drops a request for another game, so nothing opens by itself later', async () => {
            useChecks.setState({ openFor: 'other.steam.game' });
            render(view());
            await flush();
            expect(dialog()).toBeNull();
            expect(useChecks.getState().openFor).toBeNull();
            expect(CHECKS.map(count)).toEqual([0, 0, 0]);
        });
    });

    it('looks at the loaders again when one was installed or updated since the check', async () => {
        useChecks.setState({ verify: { [game.id]: true } });
        const withLoader = (version: string): ManagedGame => ({
            ...game,
            modloaders: [{ kind: 'ue4ss', state: 'installed', required: true, installedVersion: version, installedFrom: 'github', external: false, needsNexusLink: false, nexusUrl: null }],
        });
        const show = (g: ManagedGame) => wrap(<InstalledView game={g} ctx={ctx} onOpenDetails={() => undefined} onInstallFile={() => undefined} onBrowse={() => undefined} picking={false} />);
        render(show(withLoader('v3.0.0')));
        await flush();
        expect(count('modloader.checkUpdates')).toBe(1);
        cleanup();
        render(show(withLoader('v3.0.1')));
        await flush();
        expect(count('modloader.checkUpdates')).toBe(2);
    });
});

describe('installed mod switch', () => {
    function Harness() {
        // The page's own mod list: what the switch waits for.
        useCommandQuery('mods.list', { gameId: game.id });
        return <InstalledSwitch gameId={game.id} mod={mod} />;
    }

    it('keeps the chosen value until the reloaded list arrives', async () => {
        render(wrap(<Harness />));
        await flush();
        let deliver: () => void = () => undefined;
        answer = async (command) => {
            if (command === 'mods.list') await new Promise<void>((resolve) => (deliver = resolve));
            return { ok: true, value: command === 'mods.list' ? [mod] : null };
        };
        const toggle = () => document.body.querySelector<HTMLButtonElement>('[role="switch"]');
        await act(async () => toggle()?.click());
        await flush();
        // The call has returned; the list has not: still the chosen value, and no second toggle meanwhile.
        expect(count('mods.setEnabled')).toBe(1);
        expect(toggle()?.getAttribute('aria-checked')).toBe('false');
        expect(toggle()?.disabled).toBe(true);
        await act(async () => deliver());
        await flush();
        // The list is back (unchanged here): the switch shows what the list says.
        expect(toggle()?.getAttribute('aria-checked')).toBe('true');
        expect(toggle()?.disabled).toBe(false);
    });

    it('goes back at once when the switch fails', async () => {
        render(wrap(<Harness />));
        await flush();
        answer = (command) => (command === 'mods.setEnabled' ? { ok: false, error: { code: 'IO', message: 'Close the game and try again' } } : { ok: true, value: [mod] });
        const toggle = () => document.body.querySelector<HTMLButtonElement>('[role="switch"]');
        await act(async () => toggle()?.click());
        await flush();
        expect(toggle()?.getAttribute('aria-checked')).toBe('true');
        expect(toggle()?.disabled).toBe(false);
    });
});

describe('CollectionsDialog', () => {
    const dialog = () => wrap(<CollectionsDialog game={game} open onOpenChange={() => undefined} />);

    it('says the collections could not be loaded, rather than that there are none', async () => {
        answer = (command) => (command === 'mods.collections' ? { ok: false, error: { code: 'NOT_FOUND', message: 'mod-profiles.json is unreadable' } } : { ok: true, value: [] });
        render(dialog());
        await flush();
        expect(document.body.textContent).not.toContain('No collections yet');
        expect(document.body.querySelector('[role="alert"]')?.textContent).toContain('mod-profiles.json is unreadable');

        answer = () => ({ ok: true, value: [] });
        const retry = [...document.body.querySelectorAll('button')].find((b) => b.textContent === 'Try Again');
        await act(async () => retry?.click());
        await flush();
        expect(document.body.textContent).toContain('No collections yet');
    });
});
