/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/mods/mods-dialogs.test.tsx
* 
* Tests for the local archive install dialog, the collection plan dialog and the check mods dialog.
* 
*/
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { CollectionPlan, InstalledMod, LocalArchivePreview, ManagedGame } from '@shared/types';
import { createQueryClient } from '@/data';
import { act, cleanup, render } from '@/test/render';
import { Toaster } from '@/components/ui/Toast';
import { CheckModsDialog } from './CheckModsDialog';
import { LocalInstallDialog } from '@/components/mods/LocalInstallDialog';
import { PlanDialog } from '@/components/mods/PlanDialog';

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
        archiveName: 'a.zip', archiveAvailable: true, installedAt: '2025-01-01T00:00:00Z', fileCount: 1, gameBuild: null, files: [], pictureUrl: null, summary: null,
    },
    {
        key: 'nexus:30', source: 'nexus', name: 'Old Thing', version: '1.0', enabled: true, target: 'pakMods', nexus: { modId: 30, fileId: 300 },
        archiveName: 'b.zip', archiveAvailable: true, installedAt: '2025-01-01T00:00:00Z', fileCount: 1, gameBuild: null, files: [], pictureUrl: null, summary: null,
    },
];

const plan: CollectionPlan = {
    planId: 'plan-1',
    gameId: game.id,
    title: 'Friends <b>server</b>',
    info: { name: 'Friends <b>server</b>', description: 'First line\nsecond <i>line</i>', author: 'Pal\u202EFriend', version: '2.3' },
    loaders: [
        { kind: 'ue4ss', version: 'v3.0.1', installedVersion: 'v3', state: 'different' },
        { kind: 'dna', version: '1.2.0', installedVersion: null, state: 'install' },
    ],
    canApply: false,
    items: [
        { nexus: { modId: 10, fileId: 100 }, modKey: 'nexus:10', name: 'Brand New', version: '2.0', action: 'install', enabled: true, switch: null, blocked: null },
        { nexus: { modId: 11, fileId: 110 }, modKey: 'nexus:11', name: 'New But Off', version: '1.0', action: 'install', enabled: false, switch: 'off', blocked: null },
        { nexus: { modId: 20, fileId: 200 }, modKey: 'nexus:20', name: 'Kept but off', version: '1.0', action: 'keep', enabled: true, switch: 'on', blocked: null },
        { nexus: { modId: 21, fileId: 210 }, modKey: 'nexus:21', name: 'On But Listed Off', version: '1.0', action: 'keep', enabled: false, switch: 'off', blocked: null },
        { nexus: { modId: 30, fileId: 300 }, modKey: 'nexus:30', name: 'Old Thing', version: '1.0', action: 'unlisted', enabled: false, switch: 'off', blocked: null },
        { nexus: null, modKey: 'local:mine', name: 'My Own', version: null, action: 'unlisted', enabled: false, switch: 'off', blocked: null },
        { nexus: { modId: 40, fileId: 400 }, modKey: 'nexus:40', name: 'Premium Only', version: '1.0', action: 'install', enabled: true, switch: null, blocked: 'Needs Nexus Mods Premium' },
        { nexus: null, modKey: 'local:gone', name: 'Gone Local', version: null, action: 'missing', enabled: true, switch: null, blocked: null },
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
    placed: [{ path: 'CoolMod/Scripts/main.lua', dest: 'Pal/Binaries/Win64/Mods/CoolMod/Scripts/main.lua', rule: 'builtin:ue4ss-mod' }],
    needs: [],
    managed: [],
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
    const section = (id: string) => document.body.querySelector(`[data-section="${id}"]`);

    it('shows every group, blocked reasons, and switches unlisted mods off without removing them by default', async () => {
        render(wrap(<PlanDialog plan={plan} open onOpenChange={() => undefined} />));
        await flush();
        const body = document.body;
        // Title is untrusted text: rendered literally, never as markup.
        expect(body.textContent).toContain('Friends <b>server</b>');
        expect(body.querySelector('b')).toBeNull();
        expect(section('install')?.textContent).toContain('Brand New');
        expect(section('install')?.textContent).toContain('Installed switched off');
        expect(section('blocked')?.textContent).toContain('Needs Nexus Mods Premium');
        expect(section('switchOn')?.textContent).toContain('Kept but off');
        expect(section('switchOff')?.textContent).toContain('On But Listed Off');
        expect(section('missing')?.textContent).toContain('Gone Local');
        const unlisted = section('unlisted');
        expect(unlisted?.textContent).toContain('Old Thing');
        expect(unlisted?.textContent).toContain('My Own');
        expect(unlisted?.textContent).toContain('Switched off');
        expect(unlisted?.textContent).not.toContain('Will be removed');
        // DNA, 2 installs, 1 on, 1 off and the two unlisted mods switched off.
        const apply = button(/Skip Blocked, Apply 7/);
        expect(apply.disabled).toBe(false);
        expect(apply.textContent).toContain('Installs DNA, installs 2, turns 1 on, turns 3 off');
    });

    it('shows what the collection says about itself at the top, as plain text', async () => {
        render(wrap(<PlanDialog plan={plan} open onOpenChange={() => undefined} />));
        await flush();
        const about = section('about');
        // The author's text-reordering character is gone.
        expect(about?.textContent).toContain('by PalFriend');
        expect(about?.textContent).toContain('version 2.3');
        expect(about?.textContent).toContain('second <i>line</i>');
        expect(about?.querySelector('i')).toBeNull();
        // A bare list of mods has nothing to say.
        cleanup();
        render(wrap(<PlanDialog plan={{ ...plan, planId: 'plan-2', info: null }} open onOpenChange={() => undefined} />));
        await flush();
        expect(section('about')).toBeNull();
    });

    it('says what happens to each mod loader: a missing one is installed, another version is left as it is', async () => {
        render(wrap(<PlanDialog plan={plan} open onOpenChange={() => undefined} />));
        await flush();
        const loaders = section('loaders');
        const line = (kind: string) => loaders?.querySelector(`[data-loader="${kind}"]`)?.textContent ?? '';
        expect(line('ue4ss')).toContain('UE4SS');
        expect(line('ue4ss')).toContain('made with v3.0.1');
        expect(line('ue4ss')).toContain('You have v3: yours is left as it is');
        expect(line('dna')).toContain('It is installed first');

        cleanup();
        const told: CollectionPlan = {
            ...plan,
            planId: 'plan-3',
            canApply: true,
            items: [],
            loaders: [
                { kind: 'ue4ss', version: null, installedVersion: null, state: 'needsLink' },
                { kind: 'dna', version: '1.0', installedVersion: null, state: 'unsupported' },
            ],
        };
        render(wrap(<PlanDialog plan={told} open onOpenChange={() => undefined} />));
        await flush();
        expect(section('loaders')?.textContent).toContain('Mod Manager Download');
        expect(section('loaders')?.textContent).toContain('not set up for it here');
        // Nothing the app can do about either: nothing to apply.
        expect(() => button(/Apply/)).toThrow();

        // A loader that is installed as the collection has it is not mentioned.
        cleanup();
        render(wrap(<PlanDialog plan={{ ...told, planId: 'plan-4', loaders: [{ kind: 'ue4ss', version: 'v3', installedVersion: 'v3', state: 'same' }] }} open onOpenChange={() => undefined} />));
        await flush();
        expect(section('loaders')).toBeNull();
    });

    it('applies with removeUnlisted only after the user opts in, and never offers to remove a mod without a Nexus page', async () => {
        const onOpenChange = vi.fn();
        const onApplied = vi.fn();
        render(wrap(<PlanDialog plan={plan} open onOpenChange={onOpenChange} onApplied={onApplied} />));
        await flush();
        const checkbox = section('unlisted')?.querySelector('button[role="checkbox"]') as HTMLButtonElement;
        await act(async () => checkbox.click());
        const rows = [...(section('unlisted')?.querySelectorAll('li') ?? [])].map((li) => li.textContent ?? '');
        expect(rows.find((text) => text.includes('Old Thing'))).toContain('Will be removed');
        expect(rows.find((text) => text.includes('My Own'))).toContain('Switched off');
        const apply = button(/Skip Blocked, Apply 7/);
        expect(apply.textContent).toContain('turns 2 off, removes 1');
        await act(async () => apply.click());
        await flush();
        expect(invoke).toHaveBeenCalledWith('mods.applyPlan', { planId: 'plan-1', removeUnlisted: true, skipBlocked: true });
        expect(onOpenChange).toHaveBeenCalledWith(false);
        expect(onApplied).toHaveBeenCalled();
    });

    it('offers no removal when only mods without a Nexus page are unlisted', async () => {
        const local = plan.items.filter((i) => i.modKey === 'local:mine');
        render(wrap(<PlanDialog plan={{ ...plan, canApply: true, loaders: [], items: local }} open onOpenChange={() => undefined} />));
        await flush();
        expect(section('unlisted')?.querySelector('button[role="checkbox"]')).toBeNull();
        expect(section('unlisted')?.textContent).toContain('switched off and stays installed');
        expect(button(/Apply 1 change/).disabled).toBe(false);
    });

    it('says when nothing would change', async () => {
        const kept = { nexus: { modId: 30, fileId: 300 }, modKey: 'nexus:30', name: 'Old Thing', version: '1.0', action: 'keep' as const, enabled: true, switch: null, blocked: null };
        render(wrap(<PlanDialog plan={{ ...plan, canApply: true, loaders: [], items: [kept] }} open onOpenChange={() => undefined} />));
        await flush();
        expect(document.body.textContent).toContain('Your mods already match this collection');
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
        await act(async () => button(/Choose Location/).click());
        const radio = [...document.body.querySelectorAll('button[role="radio"]')].find((r) => r.textContent?.includes('Pak mods')) as HTMLButtonElement;
        // Radix radios select on focus/keyboard; click works in jsdom through the same handler.
        await act(async () => {
            radio.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
            radio.click();
        });
        await flush();
        expect(invoke).toHaveBeenCalledWith('mods.previewLocal', { gameId: game.id, archivePath: preview.archivePath, target: 'pakMods' });
        // The accent block reads "Install Mod" with "Into Pak mods (~mods)" under it.
        await act(async () => button(/^Install Mod/).click());
        await flush();
        expect(invoke).toHaveBeenCalledWith('mods.installLocal', { gameId: game.id, archivePath: preview.archivePath, name: 'CoolMod', target: 'pakMods', overwriteManaged: false });
        expect(onClose).toHaveBeenCalled();
    });

    it('cancel calls onClose and never closes the window', async () => {
        const onClose = vi.fn();
        const windowClose = vi.spyOn(window, 'close').mockImplementation(() => undefined);
        render(wrap(<LocalInstallDialog game={game} archivePath={preview.archivePath} onClose={onClose} />));
        await flush();
        await act(async () => button(/^Cancel/).click());
        expect(onClose).toHaveBeenCalled();
        expect(windowClose).not.toHaveBeenCalled();
        windowClose.mockRestore();
    });

    it('offers the DNA folders only for games that support DNA', async () => {
        render(wrap(<LocalInstallDialog game={game} archivePath={preview.archivePath} onClose={() => undefined} />));
        await flush();
        await act(async () => button(/Choose Location/).click());
        const labels = () => [...document.body.querySelectorAll('button[role="radio"]')].map((r) => r.textContent ?? '');
        expect(labels().some((l) => l.includes('DNA mods (DNA\\Mods)'))).toBe(true);
        expect(labels().some((l) => l.includes('DNA patches (DNA\\Patches)'))).toBe(true);
        cleanup();
        const ue4ssOnly = { ...game, modloaders: game.modloaders.filter((m) => m.kind !== 'dna') };
        render(wrap(<LocalInstallDialog game={ue4ssOnly} archivePath={preview.archivePath} onClose={() => undefined} />));
        await flush();
        await act(async () => button(/Choose Location/).click());
        expect(labels().some((l) => l.includes('DNA'))).toBe(false);
    });
});

describe('CheckModsDialog', () => {
    it('reports only the repairs that started and shows the error of the one that failed', async () => {
        const bridge = async (command: string, args?: { modKey?: string }) =>
            command === 'mods.repair' && args?.modKey === 'nexus:30'
                ? { ok: false, error: { code: 'INTERNAL', message: 'Repair broke' } }
                : { ok: true, value: command === 'mods.repair' ? { jobId: 'job-3' } : await invoke(command) };
        (window as unknown as { api: unknown }).api = { invoke: bridge, on: () => () => undefined, pathForFile: () => '' };
        const ctx = { game, hasKey: true, isPremium: false, nxmLinks: true, installed: new Map(), installedFiles: new Map(), cached: new Set<string>() };
        const report = (mod: InstalledMod) => ({ modKey: mod.key, name: mod.name, ok: false, missing: ['x'], modified: [] });
        render(
            wrap(
                <>
                    <CheckModsDialog
                        game={game}
                        ctx={ctx}
                        mods={installed}
                        updateMap={new Map()}
                        updates={{ ran: false, loading: false, error: null, data: undefined, skipped: 'noKey' }}
                        verify={{ ran: true, loading: false, error: null, data: installed.map(report) }}
                        loaders={{ ran: true, loading: false, error: null, data: [] }}
                        requirements={{ ran: true, loading: false, error: null, data: [] }}
                        open
                        onOpenChange={() => undefined}
                        onCheckAgain={() => undefined}
                    />
                    <Toaster />
                </>,
            ),
        );
        await flush();
        await act(async () => button(/Repair All/).click());
        await flush();
        const toasts = [...document.body.querySelectorAll('[data-toast]')].map((el) => el.textContent ?? '');
        expect(toasts.some((text) => text.includes('Repairing Kept but off.'))).toBe(true);
        expect(toasts.some((text) => text.includes('Repairing 2'))).toBe(false);
        expect(toasts.some((text) => text.includes('Repair broke'))).toBe(true);
    });
});
