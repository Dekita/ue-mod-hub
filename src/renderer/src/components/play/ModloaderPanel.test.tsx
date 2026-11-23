// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Job } from '@shared/types';
import { act, cleanup, render } from '@/test/render';
import { ModloaderPanelView } from './ModloaderPanel';
import type { ModloaderPanelViewProps } from './ModloaderPanel';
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
    createdAt: '2026-01-01T00:00:00.000Z',
    finishedAt: null,
};

function renderPanel(view: ModloaderView, overrides: Partial<ModloaderPanelViewProps> = {}) {
    const handlers = {
        onInstall: vi.fn(),
        onReinstall: vi.fn(),
        onUninstall: vi.fn(),
        onConfigure: vi.fn(),
        onReveal: vi.fn(),
        onShowActivity: vi.fn(),
    };
    const { container } = render(
        <ModloaderPanelView game={{ name: 'Palworld', valid: true }} view={view} {...handlers} {...overrides} />,
    );
    // Block buttons carry a title line and an optional subtitle; match on the title.
    const button = (label: string) =>
        [...container.querySelectorAll('button')].find((b) => (b.querySelector('.umh-blk-title')?.textContent ?? b.textContent)?.trim() === label);
    return { container, handlers, button };
}

describe('ModloaderPanelView', () => {
    it('renders nothing when hidden', () => {
        const { container } = renderPanel({ kind: 'hidden' });
        expect(container.innerHTML).toBe('');
    });

    it('explains and offers install when required and missing', () => {
        const { container, handlers, button } = renderPanel({ kind: 'notInstalled', required: true, lastError: null });
        expect(container.textContent).toContain('Not installed');
        expect(container.textContent).toContain('Most mods for Palworld need UE4SS');
        const install = button('Install UE4SS');
        expect(install).toBeDefined();
        act(() => install!.click());
        expect(handlers.onInstall).toHaveBeenCalledOnce();
    });

    it('says the loader is optional when not required, and shows the last failure', () => {
        const { container } = renderPanel({ kind: 'notInstalled', required: false, lastError: 'Connection reset' });
        expect(container.textContent).toContain('Some mods for Palworld need UE4SS');
        expect(container.querySelector('[role="alert"]')?.textContent).toContain('Connection reset');
    });

    it('disables install when the game folder is invalid', () => {
        const { button } = renderPanel({ kind: 'notInstalled', required: true, lastError: null }, { game: { name: 'Palworld', valid: false } });
        expect(button('Install UE4SS')?.disabled).toBe(true);
    });

    it('shows inline progress for a running install', () => {
        const { container, handlers, button } = renderPanel({ kind: 'installing', job: runningJob, reinstall: false });
        expect(container.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('42');
        expect(container.textContent).toContain('Downloading 4.2 / 10 MB');
        expect(container.textContent).toContain('42%');
        expect(button('Install UE4SS')).toBeUndefined();
        act(() => button('Show activity')!.click());
        expect(handlers.onShowActivity).toHaveBeenCalledOnce();
    });

    it('shows an indeterminate starting state before the job is reported', () => {
        const { container } = renderPanel({ kind: 'installing', job: null, reinstall: true });
        expect(container.textContent).toContain('Reinstalling…');
        expect(container.textContent).toContain('Starting install…');
        expect(container.querySelector('[role="progressbar"]')?.hasAttribute('aria-valuenow')).toBe(false);
    });

    it('shows version, channel and management actions when installed', () => {
        const { container, handlers, button } = renderPanel({ kind: 'installed', version: 'v3.0.1', channel: 'experimental', external: false, lastError: null });
        expect(container.textContent).toContain('v3.0.1');
        expect(container.textContent).toContain('Experimental');
        act(() => button('UE4SS settings')!.click());
        act(() => button('Reinstall')!.click());
        act(() => button('Uninstall')!.click());
        expect(handlers.onConfigure).toHaveBeenCalledOnce();
        expect(handlers.onReinstall).toHaveBeenCalledOnce();
        expect(handlers.onUninstall).toHaveBeenCalledOnce();
    });

    it('explains an install made outside the app and does not offer uninstall', () => {
        const { container, button } = renderPanel({ kind: 'installed', version: null, channel: null, external: true, lastError: null });
        expect(container.textContent).toContain('Installed outside UE Mod Hub');
        expect(container.textContent).toContain('Unknown');
        expect(button('Uninstall')?.disabled).toBe(true);
        expect(button('Reinstall')?.disabled).toBe(false);
    });
});
