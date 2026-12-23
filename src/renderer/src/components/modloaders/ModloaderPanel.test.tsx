/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/modloaders/ModloaderPanel.test.tsx
* 
* Tests for the mod loader row view across its states and its install, configure and reveal buttons.
* 
*/
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Job } from '@shared/types';
import { act, cleanup, render } from '@/test/render';
import { ModloaderRowView } from './ModloaderPanel';
import type { ModloaderRowViewProps } from './ModloaderPanel';
import type { ModloaderView } from './modloader-state';

afterEach(cleanup);

const runningJob: Job = {
    id: 'job-1',
    kind: 'modloader',
    title: 'Install UE4SS',
    gameId: 'palworld.steam.game',
    state: 'running',
    progress: 0.42,
    detail: 'Downloading 4.2 / 10 MB',
    cancellable: true,
    error: null,
    log: [],
    notices: [],
    question: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    finishedAt: null,
};

const NEXUS = 'https://www.nexusmods.com/site/mods/1204';

function renderRow(view: ModloaderView, overrides: Partial<ModloaderRowViewProps> = {}) {
    const handlers = {
        onInstall: vi.fn(),
        onReinstall: vi.fn(),
        onUninstall: vi.fn(),
        onConfigure: vi.fn(),
        onReveal: vi.fn(),
        onOpenNexus: vi.fn(),
        onShowActivity: vi.fn(),
    };
    const { container } = render(<ModloaderRowView game={{ id: 'g', name: 'Palworld', valid: true }} view={view} {...handlers} {...overrides} />);
    // Block buttons carry a title line and an optional subtitle; match on the title.
    const button = (label: string) =>
        [...container.querySelectorAll('button')].find((b) => (b.querySelector('.umh-blk-title')?.textContent ?? b.textContent)?.trim() === label);
    return { container, handlers, button };
}

describe('ModloaderRowView', () => {
    it('names the loader, explains it and offers install when required and missing', () => {
        const { container, handlers, button } = renderRow({ state: 'notInstalled', kind: 'ue4ss', required: true, nexusLink: null, failure: null });
        expect(container.querySelector('h2')?.textContent).toBe('UE4SS Mod Loader');
        expect(container.textContent).toContain('Most mods for this game need it!');
        expect(container.textContent).toContain('Runs Lua, C++ and Blueprint mods');
        act(() => button('Install UE4SS')!.click());
        expect(handlers.onInstall).toHaveBeenCalledOnce();
    });

    it('renders the DNA loader with its own name and install block', () => {
        const { container, button } = renderRow({ state: 'notInstalled', kind: 'dna', required: false, nexusLink: null, failure: null }, { heading: 'h3' });
        expect(container.querySelector('h3')?.textContent).toBe('DNA Mod Loader');
        expect(container.textContent).toContain('Press F2 in game');
        expect(button('Install DNA')).toBeDefined();
    });

    it('sends the user to Nexus instead of installing when it needs a mod manager download', () => {
        const { container, handlers, button } = renderRow({ state: 'notInstalled', kind: 'dna', required: false, nexusLink: NEXUS, failure: null });
        expect(button('Install DNA')).toBeUndefined();
        expect(container.textContent).toContain('Use Mod Manager Download there');
        expect(container.textContent).toContain('can’t download it directly');
        act(() => button('Get It On Nexus Mods')!.click());
        expect(handlers.onOpenNexus).toHaveBeenCalledOnce();
    });

    it('explains a premium failure once and offers the Nexus page', () => {
        const failure = { code: 'NEXUS_PREMIUM_REQUIRED', message: '403' };
        const { container, button } = renderRow({ state: 'notInstalled', kind: 'ue4ss', required: true, nexusLink: NEXUS, failure });
        expect(container.querySelector('[role="alert"]')?.textContent).toContain('need Premium');
        expect(container.textContent).not.toContain('can’t download it directly');
        expect(button('Get It On Nexus Mods')).toBeDefined();
    });

    it('turns IO failures into "close the game"', () => {
        const { container } = renderRow({ state: 'notInstalled', kind: 'dna', required: false, nexusLink: null, failure: { code: 'IO', message: 'EBUSY' } });
        expect(container.querySelector('[role="alert"]')?.textContent).toContain('Close the game');
    });

    it('disables install when the game folder is invalid', () => {
        const { button } = renderRow({ state: 'notInstalled', kind: 'ue4ss', required: true, nexusLink: null, failure: null }, { game: { id: 'g', name: 'Palworld', valid: false } });
        expect(button('Install UE4SS')?.disabled).toBe(true);
    });

    it('shows inline progress for a running install', () => {
        const { container, handlers, button } = renderRow({ state: 'installing', kind: 'ue4ss', job: runningJob, reinstall: false });
        expect(container.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('42');
        expect(container.textContent).toContain('Downloading 4.2 / 10 MB');
        expect(container.textContent).toContain('42%');
        expect(button('Install UE4SS')).toBeUndefined();
        act(() => button('Show Activity')!.click());
        expect(handlers.onShowActivity).toHaveBeenCalledOnce();
    });

    it('shows UE4SS settings only for UE4SS', () => {
        const installed = { state: 'installed' as const, version: '1.2.0', from: 'github' as const, external: false, nexusLink: null, failure: null };
        const ue4ss = renderRow({ ...installed, kind: 'ue4ss' });
        act(() => ue4ss.button('UE4SS Settings')!.click());
        act(() => ue4ss.button('Reinstall')!.click());
        act(() => ue4ss.button('Uninstall')!.click());
        act(() => ue4ss.button('Open Folder')!.click());
        expect(ue4ss.handlers.onConfigure).toHaveBeenCalledOnce();
        expect(ue4ss.handlers.onReinstall).toHaveBeenCalledOnce();
        expect(ue4ss.handlers.onUninstall).toHaveBeenCalledOnce();
        expect(ue4ss.handlers.onReveal).toHaveBeenCalledOnce();
        cleanup();
        const dna = renderRow({ ...installed, kind: 'dna' });
        expect(dna.button('UE4SS Settings')).toBeUndefined();
        expect(dna.container.textContent).toMatch(/1\.2\.0\s+·\s+from GitHub/);
    });

    it('shows the Steam launch option Proton needs, only for an installed UE4SS on Linux', () => {
        const installed = { state: 'installed' as const, version: '1.2.0', from: 'github' as const, external: false, nexusLink: null, failure: null };
        const linux = renderRow({ ...installed, kind: 'ue4ss' }, { protonNote: true });
        expect(linux.container.textContent).toContain('WINEDLLOVERRIDES="dwmapi=n,b" %command%');
        expect(linux.button('Copy Launch Option')).toBeDefined();
        cleanup();
        expect(renderRow({ ...installed, kind: 'ue4ss' }).container.querySelector('[data-proton-note]')).toBeNull();
        cleanup();
        expect(renderRow({ ...installed, kind: 'dna' }, { protonNote: true }).container.querySelector('[data-proton-note]')).toBeNull();
    });

    it('explains an install made outside the app and does not offer uninstall', () => {
        const { container, button } = renderRow({ state: 'installed', kind: 'ue4ss', version: null, from: null, external: true, nexusLink: null, failure: null });
        expect(container.textContent).toContain('Installed outside UE Mod Hub');
        expect(button('Uninstall')?.disabled).toBe(true);
        expect(button('Reinstall')?.disabled).toBe(false);
    });

    it('lists missing parts with an install or a Nexus button each', () => {
        const { container, button } = renderRow({
            state: 'installed',
            kind: 'dna',
            version: '1.0',
            from: 'nexus',
            external: false,
            missingParts: [
                { id: 'profile', name: 'Stellar Blade profile', needsNexusLink: true, nexusUrl: 'https://www.nexusmods.com/stellarblade/mods/2' },
                { id: 'extra', name: 'Extra', needsNexusLink: false, nexusUrl: null },
            ],
            nexusLink: null,
            failure: null,
        });
        expect(container.textContent).toContain('also needs: Stellar Blade profile, Extra');
        expect(button('Get Stellar Blade profile On Nexus Mods')).toBeDefined();
        expect(button('Install Extra')).toBeDefined();
    });

    it('offers no reinstall for a loader the game config does not list (installed by hand)', () => {
        const { container, button } = renderRow({ state: 'installed', kind: 'dna', version: null, from: null, external: true, unlisted: true, nexusLink: null, failure: null });
        expect(container.textContent).toContain('doesn’t install it for this game');
        expect(button('Reinstall')).toBeUndefined();
        expect(button('Uninstall')?.disabled).toBe(true);
        expect(button('Open Folder')).toBeDefined();
    });
});
