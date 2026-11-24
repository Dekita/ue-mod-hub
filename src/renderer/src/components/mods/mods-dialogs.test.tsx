// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { InstalledMod, LocalArchivePreview, ManagedGame, ModListPlan } from '@shared/types';
import { createQueryClient } from '@/data';
import { act, cleanup, render } from '@/test/render';
import { LocalInstallDialog } from './LocalInstallDialog';
import { PlanDialog } from './PlanDialog';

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
    modloaders: [
        { kind: 'ue4ss', state: 'installed', required: true, installedVersion: 'v3', installedFrom: 'github', external: false, needsNexusLink: false, nexusUrl: null },
        { kind: 'dna', state: 'notInstalled', required: false, installedVersion: null, installedFrom: null, external: false, needsNexusLink: false, nexusUrl: null },
    ],
    installedModCount: 1,
    enabledModCount: 0,
};

const installed: InstalledMod[] = [
    {
        key: 'nexus:20', source: 'nexus', name: 'Kept but off', version: '1.0', enabled: false, target: 'pakMods', nexus: { modId: 20, fileId: 200 },
        archiveName: 'a.zip', archiveAvailable: true, installedAt: '2025-01-01T00:00:00Z', fileCount: 1, files: [], pictureUrl: null, summary: null,
    },
    {
        key: 'nexus:30', source: 'nexus', name: 'Old Thing', version: '1.0', enabled: true, target: 'pakMods', nexus: { modId: 30, fileId: 300 },
        archiveName: 'b.zip', archiveAvailable: true, installedAt: '2025-01-01T00:00:00Z', fileCount: 1, files: [], pictureUrl: null, summary: null,
    },
];

const plan: ModListPlan = {
    planId: 'plan-1',
    gameId: game.id,
    title: 'Friends <b>server</b>',
    canApply: false,
    items: [
        { modId: 10, fileId: 100, name: 'Brand New', version: '2.0', action: 'install', blocked: null },
        { modId: 20, fileId: 200, name: 'Kept but off', version: '1.0', action: 'keep', blocked: null },
        { modId: 30, fileId: 300, name: 'Old Thing', version: '1.0', action: 'remove', blocked: null },
        { modId: 40, fileId: 400, name: 'Premium Only', version: '1.0', action: 'install', blocked: 'Needs Nexus Mods Premium' },
    ],
};

const preview: LocalArchivePreview = {
    archivePath: 'C:\\Downloads\\CoolMod.zip',
    suggestedName: 'CoolMod',
    suggestedTarget: 'ue4ssMods',
    entries: [
        { path: 'CoolMod/', isDirectory: true, sizeBytes: 0 },
        { path: 'CoolMod/Scripts/main.lua', isDirectory: false, sizeBytes: 4210 },
        { path: 'readme.url', isDirectory: false, sizeBytes: 120 },
    ],
    skipped: [{ path: 'readme.url', reason: 'Unsupported file type' }],
};

const invoke = vi.fn(async (command: string, args?: { target?: string }) => {
    if (command === 'games.list') return [game];
    if (command === 'mods.list') return installed;
    if (command === 'mods.previewLocal') return { ...preview, suggestedTarget: args?.target ?? preview.suggestedTarget };
    if (command === 'mods.applyPlan') return { jobId: 'job-1' };
    if (command === 'mods.installLocal') return { jobId: 'job-2' };
    return null;
});

beforeEach(() => {
    invoke.mockClear();
    // the preload bridge resolves with the wire response; `call()` unwraps it
    const bridge = async (command: string, args?: { target?: string }) => ({ ok: true, value: await invoke(command, args) });
    (window as unknown as { api: unknown }).api = { invoke: bridge, on: () => () => undefined, pathForFile: () => '' };
});
afterEach(cleanup);

async function flush() {
    for (let i = 0; i < 5; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}

function wrap(ui: ReactNode) {
    return <QueryClientProvider client={createQueryClient()}>{ui}</QueryClientProvider>;
}

function button(label: RegExp): HTMLButtonElement {
    const found = [...document.body.querySelectorAll('button')].find((b) => label.test(b.textContent ?? ''));
    if (!found) throw new Error(`no button ${label}`);
    return found;
}

describe('PlanDialog', () => {
    it('shows every group, blocked reasons, and keeps unlisted mods by default', async () => {
        render(wrap(<PlanDialog plan={plan} open onOpenChange={() => undefined} />));
        await flush();
        const body = document.body;
        // Title is untrusted text: rendered literally, never as markup.
        expect(body.textContent).toContain('Friends <b>server</b>');
        expect(body.querySelector('b')).toBeNull();
        expect(body.querySelector('[data-section="install"]')?.textContent).toContain('Brand New');
        expect(body.querySelector('[data-section="blocked"]')?.textContent).toContain('Needs Nexus Mods Premium');
        expect(body.querySelector('[data-section="reenable"]')?.textContent).toContain('Kept but off');
        const remove = body.querySelector('[data-section="remove"]');
        expect(remove?.textContent).toContain('Old Thing');
        expect(remove?.textContent).toContain('Stays installed');
        // install + re-enable; the removal is not counted until the box is ticked
        expect(button(/Skip blocked, apply 2/).disabled).toBe(false);
    });

    it('applies with removeUnlisted only after the user opts in', async () => {
        const onOpenChange = vi.fn();
        render(wrap(<PlanDialog plan={plan} open onOpenChange={onOpenChange} />));
        await flush();
        const checkbox = document.body.querySelector('[data-section="remove"] button[role="checkbox"]') as HTMLButtonElement;
        await act(async () => checkbox.click());
        expect(document.body.querySelector('[data-section="remove"]')?.textContent).toContain('Will be removed');
        await act(async () => button(/Skip blocked, apply 3/).click());
        await flush();
        expect(invoke).toHaveBeenCalledWith('mods.applyPlan', { planId: 'plan-1', removeUnlisted: true, skipBlocked: true });
        expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('says when nothing would change', async () => {
        render(wrap(<PlanDialog plan={{ ...plan, canApply: true, items: [{ modId: 30, fileId: 300, name: 'Old Thing', version: '1.0', action: 'keep', blocked: null }] }} open onOpenChange={() => undefined} />));
        await flush();
        expect(document.body.textContent).toContain('Your mods already match this list');
        expect(() => button(/Apply/)).toThrow();
    });

    it('renders nothing without a plan', () => {
        const { container } = render(wrap(<PlanDialog plan={null} open onOpenChange={() => undefined} />));
        expect(container.innerHTML).toBe('');
    });
});

describe('LocalInstallDialog', () => {
    it('previews the archive tree, skipped files and the resolved target', async () => {
        render(wrap(<LocalInstallDialog game={game} archivePath={preview.archivePath} onClose={() => undefined} />));
        await flush();
        const tree = document.body.querySelector('[data-testid="archive-tree"]');
        expect(tree?.textContent).toContain('main.lua');
        expect(tree?.querySelector('[data-skipped="true"]')?.textContent).toContain('readme.url');
        expect(document.body.querySelector('[data-testid="skipped"]')?.textContent).toContain('Unsupported file type');
        expect(document.body.querySelector('[data-testid="target-current"]')?.textContent).toBe('Automatic: UE4SS mods');
        expect((document.body.querySelector('input') as HTMLInputElement).value).toBe('CoolMod');
    });

    it('re-previews when the target changes and installs with it', async () => {
        const onClose = vi.fn();
        render(wrap(<LocalInstallDialog game={game} archivePath={preview.archivePath} onClose={onClose} />));
        await flush();
        await act(async () => button(/Choose location/).click());
        const radio = [...document.body.querySelectorAll('button[role="radio"]')].find((r) => r.textContent?.includes('Pak mods')) as HTMLButtonElement;
        // Radix radios select on focus/keyboard; click works in jsdom through the same handler.
        await act(async () => {
            radio.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
            radio.click();
        });
        await flush();
        expect(invoke).toHaveBeenCalledWith('mods.previewLocal', { gameId: game.id, archivePath: preview.archivePath, target: 'pakMods' });
        // The accent block reads "Install Mod" with "Into Pak mods (~mods)!" under it.
        await act(async () => button(/^Install Mod/).click());
        await flush();
        expect(invoke).toHaveBeenCalledWith('mods.installLocal', { gameId: game.id, archivePath: preview.archivePath, name: 'CoolMod', target: 'pakMods' });
        expect(onClose).toHaveBeenCalled();
    });

    it('offers the DNA folders only for games that support DNA', async () => {
        render(wrap(<LocalInstallDialog game={game} archivePath={preview.archivePath} onClose={() => undefined} />));
        await flush();
        await act(async () => button(/Choose location/).click());
        const labels = () => [...document.body.querySelectorAll('button[role="radio"]')].map((r) => r.textContent ?? '');
        expect(labels().some((l) => l.includes('DNA mods (DNA\\Mods)'))).toBe(true);
        expect(labels().some((l) => l.includes('DNA patches (DNA\\Patches)'))).toBe(true);
        cleanup();
        const ue4ssOnly = { ...game, modloaders: game.modloaders.filter((m) => m.kind !== 'dna') };
        render(wrap(<LocalInstallDialog game={ue4ssOnly} archivePath={preview.archivePath} onClose={() => undefined} />));
        await flush();
        await act(async () => button(/Choose location/).click());
        expect(labels().some((l) => l.includes('DNA'))).toBe(false);
    });
});
