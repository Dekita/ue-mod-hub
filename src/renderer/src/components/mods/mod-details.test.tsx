/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/mod-details.test.tsx
*
* Tests for which Nexus file the details dialog marks as installed and what its footer offers, and that
* the browser mock's installed mods point at the file of their own version, and stepping through a list.
*
*/
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import type { InstalledMod, ManagedGame } from '@shared/types';
import { createQueryClient, queryKeys } from '@/data';
import { initialMods, installedFileId, latestFileId, nexusFiles, nexusMedia, nexusMods } from '@/lib/mock-data';
import { act, cleanup, render } from '@/test/render';
import type { InstallContext } from './install-context';
import { ModDetails } from './ModDetails';
import { DetailsFooter } from './ModDetailsFooter';
import { FileRow } from './ModFileRow';
import { groupFiles, primaryFile } from './nexus';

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
};

const MOD_ID = 1313;
const files = nexusFiles(MOD_ID);

const installedAt = (fileId: number, version: string): InstalledMod => ({
    key: `nexus:${MOD_ID}`, source: 'nexus', name: 'Better Pal Storage', version, enabled: true, target: 'ue4ssMods', nexus: { modId: MOD_ID, fileId },
    archiveName: 'a.zip', archiveAvailable: true, installedAt: '2025-01-01T00:00:00Z', fileCount: 1, gameBuild: null, files: [], pictureUrl: null, summary: null,
});

const contextFor = (mod: InstalledMod | null): InstallContext => ({
    game,
    hasKey: true,
    isPremium: true,
    nxmLinks: true,
    installed: new Map(mod ? [[MOD_ID, mod]] : []),
    installedFiles: new Map(mod ? [[MOD_ID, [mod]]] : []),
    cached: new Set<string>(),
});

beforeEach(() => {
    const bridge = async () => ({ ok: true, value: null });
    (window as unknown as { api: unknown }).api = { invoke: bridge, on: () => () => undefined, pathForFile: () => '' };
});
afterEach(cleanup);

function wrap(ui: ReactNode) {
    return (
        <QueryClientProvider client={createQueryClient()}>
            <MemoryRouter>{ui}</MemoryRouter>
        </QueryClientProvider>
    );
}

function renderDetails(ctx: InstallContext) {
    const ordered = groupFiles(files).flatMap((g) => g.files);
    render(
        wrap(
            <>
                <ul>
                    {ordered.map((file, i) => (
                        <FileRow key={file.fileId} ctx={ctx} modId={MOD_ID} file={file} first={i === 0} />
                    ))}
                </ul>
                <DetailsFooter ctx={ctx} modId={MOD_ID} main={primaryFile(files)} filesLoading={false} pageUrl="https://www.nexusmods.com/palworld/mods/1313" />
            </>,
        ),
    );
}

const rows = () => [...document.body.querySelectorAll('li')];
const rowNamed = (name: string) => rows().find((li) => li.querySelector('.font-bold')?.textContent === name);
const buttons = () => [...document.body.querySelectorAll('button')].map((b) => b.textContent ?? '');

describe('mod details: installed file', () => {
    it('badges the file whose id is installed and offers the update when it is older than the main file', async () => {
        const old = files.find((f) => f.category === 'old');
        expect(old?.version).toBe('2.0.0');
        renderDetails(contextFor(installedAt(old?.fileId ?? 0, '2.0.0')));
        await act(async () => undefined);

        const installedRows = rows().filter((li) => li.textContent?.includes('Installed'));
        expect(installedRows).toHaveLength(1);
        expect(installedRows[0]).toBe(rowNamed('Main File (old)'));
        expect(rowNamed('Main File')?.textContent).not.toContain('Installed');
        // The footer names the version it updates to; nothing offers to "reinstall" the newer file.
        expect(buttons().some((label) => label.startsWith('Update to v2.1.0'))).toBe(true);
        expect(buttons().some((label) => label.startsWith('Reinstall Main File'))).toBe(false);
        // Open on Nexus lives in the footer.
        expect(buttons().filter((label) => label.startsWith('Open on Nexus Mods'))).toHaveLength(1);
    });

    it('offers a reinstall only when the main file itself is installed', async () => {
        renderDetails(contextFor(installedAt(latestFileId(MOD_ID), '2.1.0')));
        await act(async () => undefined);
        expect(rows().filter((li) => li.textContent?.includes('Installed'))).toEqual([rowNamed('Main File')]);
        expect(buttons().some((label) => label.startsWith('Reinstall Main File'))).toBe(true);
    });

    it('offers to add another main file alongside, and badges every installed file', async () => {
        const old = files.find((f) => f.category === 'old');
        const main = installedAt(latestFileId(MOD_ID), '2.1.0');
        const extra: InstalledMod = { ...installedAt(old?.fileId ?? 0, '2.0.0'), key: `nexus:${MOD_ID}:${old?.fileId ?? 0}` };
        renderDetails({ ...contextFor(main), installedFiles: new Map([[MOD_ID, [main, extra]]]) });
        await act(async () => undefined);
        expect(rows().filter((li) => li.textContent?.includes('Installed'))).toEqual([rowNamed('Main File'), rowNamed('Main File (old)')]);

        cleanup();
        renderDetails(contextFor(installedAt(old?.fileId ?? 0, '2.0.0')));
        await act(async () => undefined);
        const row = rowNamed('Main File');
        expect([...(row?.querySelectorAll('button') ?? [])].map((b) => b.textContent)).toEqual(expect.arrayContaining([expect.stringContaining('Update'), expect.stringContaining('Add Alongside')]));
    });
});

describe('mod details: archived file', () => {
    it('labels a downloaded archived file as out of date', async () => {
        const archived = { ...files[0]!, fileId: 999, name: 'Very Old Build', category: 'archived' as const, isPrimary: false };
        const ctx = { ...contextFor(null), cached: new Set([`${MOD_ID}:999`]) };
        render(wrap(<ul><FileRow ctx={ctx} modId={MOD_ID} file={archived} first /></ul>));
        await act(async () => undefined);
        const row = rowNamed('Very Old Build');
        expect(row?.dataset.archived).toBe('true');
        expect(row?.textContent).toContain('Archived · Out of date');
        expect(row?.textContent).toContain('shown because you have it downloaded');
    });
});

describe('mod details: previous / next', () => {
    // jsdom has no ResizeObserver; the buttons' tooltips measure themselves with one.
    beforeEach(() => {
        globalThis.ResizeObserver ??= class {
            observe() {}
            unobserve() {}
            disconnect() {}
        };
    });
    const press = (target: Element, key: string) => act(async () => void target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));

    it('steps with ‹ › and the arrow keys, but leaves arrows pressed in the tabs to the tabs', async () => {
        const steps: string[] = [];
        const nav = { index: 0, count: 3, onPrevious: null, onNext: () => steps.push('next') };
        render(wrap(<ModDetails ctx={contextFor(null)} modId={MOD_ID} nav={nav} />));
        await act(async () => undefined);
        const dialog = document.body.querySelector('[role="dialog"]');
        if (!dialog) throw new Error('no dialog');
        expect(dialog.textContent).toContain('1 of 3');

        await press(dialog, 'ArrowRight');
        await press(dialog, 'ArrowLeft'); // first in the list: nothing before it
        const tab = dialog.querySelector('[role="tab"]');
        if (!tab) throw new Error('no tab');
        await press(tab, 'ArrowRight');
        expect(steps).toEqual(['next']);

        const previous = dialog.querySelector<HTMLButtonElement>('button[aria-label="Previous mod"]');
        const next = dialog.querySelector<HTMLButtonElement>('button[aria-label="Next mod"]');
        expect(previous?.getAttribute('aria-disabled')).toBe('true');
        await act(async () => previous?.click());
        await act(async () => next?.click());
        expect(steps).toEqual(['next', 'next']);
    });

    it('shows no stepping when it was not opened from a list', async () => {
        render(wrap(<ModDetails ctx={contextFor(null)} modId={MOD_ID} />));
        await act(async () => undefined);
        expect(document.body.querySelector('button[aria-label="Next mod"]')).toBeNull();
    });
});

describe('browser mock data', () => {
    it('points every installed Nexus mod at a file of its own version when there is one', () => {
        expect(installedFileId(MOD_ID, '2.0.0')).toBe(MOD_ID * 10 + 1);
        expect(installedFileId(MOD_ID, '2.1.0')).toBe(latestFileId(MOD_ID));
        for (const mod of initialMods()['palworld.steam.game'] ?? []) {
            if (!mod.nexus) continue;
            const file = nexusFiles(mod.nexus.modId).find((f) => f.fileId === mod.nexus?.fileId);
            expect(file?.version, mod.name).toBe(mod.version);
            // The card already says where the mod came from; the summary is the mod's own.
            expect(mod.summary).not.toMatch(/installed from/i);
        }
    });
});

describe('mod details: adult mods', () => {
    beforeEach(() => {
        globalThis.ResizeObserver ??= class {
            observe() {}
            unobserve() {}
            disconnect() {}
        };
    });
    const adult = { ...(nexusMods('palworld').find((m) => m.modId === MOD_ID) ?? nexusMods('palworld')[0]!), modId: MOD_ID, adult: true, description: 'The real description' };
    const show = async (media: unknown) => {
        const answers: Record<string, unknown> = { 'nexus.mod': adult, 'nexus.media': media, 'nexus.files': [] };
        (window as unknown as { api: unknown }).api = { invoke: async (command: string) => ({ ok: true, value: answers[command] ?? null }), on: () => () => undefined, pathForFile: () => '' };
        render(wrap(<ModDetails ctx={contextFor(null)} modId={MOD_ID} />));
        for (let i = 0; i < 4; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
        return document.body.textContent ?? '';
    };

    it('shows an adult mod in full: Nexus only sends it when the account allows adult content', async () => {
        const text = await show(nexusMedia(adult));
        expect(text).toContain('The real description');
        expect(text).not.toContain('Show Picture');
    });

    it('keeps it hidden, with no way around it, when Nexus withholds it from this account', async () => {
        const text = await show({ gallery: [], tags: [], category: null, details: null });
        expect(text).not.toContain('The real description');
        expect(text).toContain('your Nexus Mods account hides');
        expect(text).not.toContain('Show Anyway');
        expect(text).not.toContain('Show Picture');
    });
});

describe('mod details: refresh and the Files tab without a key', () => {
    beforeEach(() => {
        globalThis.ResizeObserver ??= class {
            observe() {}
            unobserve() {}
            disconnect() {}
        };
    });
    const flush = async () => {
        for (let i = 0; i < 5; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    };
    const OTHER_ID = 1678;
    const modNamed = (modId: number, name: string) => ({ ...nexusMods('palworld')[0]!, modId, name, description: name });

    it('files a refresh under the mod it was asked for, also after stepping to another mod', async () => {
        const waiting: (() => void)[] = [];
        const finishRefresh = () => waiting.splice(0).forEach((resolve) => resolve());
        const invoke = async (command: string, args?: { modId?: number; refresh?: boolean }) => {
            const modId = args?.modId ?? 0;
            if (args?.refresh) await new Promise<void>((resolve) => waiting.push(resolve));
            if (command === 'nexus.mod') return modNamed(modId, args?.refresh ? `Refreshed ${modId}` : `Mod ${modId}`);
            if (command === 'nexus.files') return [];
            if (command === 'nexus.media') return { gallery: [], tags: [], category: null, details: null };
            return null;
        };
        (window as unknown as { api: unknown }).api = { invoke: async (command: string, args: never) => ({ ok: true, value: await invoke(command, args) }), on: () => () => undefined, pathForFile: () => '' };
        const client = createQueryClient();
        const show = (modId: number) => (
            <QueryClientProvider client={client}>
                <MemoryRouter>
                    <ModDetails ctx={contextFor(null)} modId={modId} />
                </MemoryRouter>
            </QueryClientProvider>
        );
        const view = render(show(MOD_ID));
        await flush();
        const refresh = [...document.body.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Refresh from'));
        if (!refresh) throw new Error('no refresh button');
        await act(async () => refresh.click());
        // Step to another mod while the refresh is still out.
        view.unmount();
        render(show(OTHER_ID));
        await flush();
        await act(async () => finishRefresh());
        await flush();
        const cached = (modId: number) => client.getQueryData<{ name: string }>(queryKeys.command('nexus.mod', { gameId: game.id, modId }))?.name;
        expect(cached(OTHER_ID)).toBe(`Mod ${OTHER_ID}`);
        expect(cached(MOD_ID)).toBe(`Refreshed ${MOD_ID}`);
    });

    it('asks for no file list without a key, and says to connect Nexus instead of showing an error', async () => {
        const asked: string[] = [];
        const invoke = async (command: string) => {
            asked.push(command);
            if (command === 'nexus.files') return { ok: false, error: { code: 'NEXUS_NO_KEY', message: 'No Nexus API key' } };
            return { ok: true, value: command === 'nexus.media' ? nexusMedia(modNamed(MOD_ID, 'Keyless')) : null };
        };
        (window as unknown as { api: unknown }).api = { invoke, on: () => () => undefined, pathForFile: () => '' };
        render(wrap(<ModDetails ctx={{ ...contextFor(null), hasKey: false, isPremium: false }} modId={MOD_ID} />));
        await flush();
        const tab = [...document.body.querySelectorAll('[role="tab"]')].find((el) => el.textContent?.startsWith('Files'));
        await act(async () => {
            tab?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
        });
        await flush();
        expect(asked).not.toContain('nexus.files');
        const panel = document.body.querySelector('[role="tabpanel"][data-state="active"]');
        expect(panel?.textContent).toContain('API key');
        expect(panel?.querySelector('[role="alert"]')).toBeNull();
    });
});
