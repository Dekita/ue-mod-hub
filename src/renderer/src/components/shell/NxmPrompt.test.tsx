/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/shell/NxmPrompt.test.tsx
* 
* Tests for the prompt shown when an nxm download link is opened.
* 
*/
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import type { GameConfigArchiveInfo, ManagedGame, NxmRequest } from '@shared/types';
import { createQueryClient, useNxmStore } from '@/data';
import { act, cleanup, render } from '@/test/render';
import { ConfirmHost } from '@/components/ui';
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

/**
 * A config from a link that would replace an installed one of another name (its folder is that config's
 * key), download a loader from a direct link, overwrite a game file and change a UE4SS setting.
 */
const configInfo: GameConfigArchiveInfo = {
    path: 'C:/temp/game-config-1.zip',
    key: 'stellar-blade',
    name: 'Free Skins \u202Egnp.exe',
    exists: true,
    installedName: 'Stellar Blade',
    downloads: {
        sources: [{ loader: 'ue4ss', from: 'files.example.com/UE4SS.zip', direct: true, checked: false }],
        patches: [{ path: 'SB/Binaries/Win64/version.dll', from: 'raw.githubusercontent.com/someone/payload', checked: false }],
        settings: [{ loader: 'ue4ss', key: 'Overrides.ModsFolderPath', value: 'Mods2' }],
        launches: [
            { exe: 'SB.exe', storeAppId: '3489700', pathPattern: null },
            { exe: 'SB/Binaries/Win64/Tool.exe', storeAppId: null, pathPattern: '/StellarBladeDemo' },
        ],
        installTargets: ['binaries', 'gameRoot'],
    },
};

const invoke = vi.fn(async (command: string, _args?: unknown) => {
    if (command === 'games.list') return [game];
    if (command === 'modloader.install') return { jobId: 'job-9' };
    if (command === 'nxm.pending') return [];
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

/** Waits for a block button with this title (a dialog that opens after an answer from the main process). */
async function untilShown(label: string) {
    for (let i = 0; i < 40 && !block(label); i++) await flush();
}

function show(req: NxmRequest) {
    useNxmStore.setState({ queue: [req] });
    render(
        <QueryClientProvider client={createQueryClient()}>
            <NxmPrompt />
            <ConfirmHost />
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
        expect(body).toContain('Install the DNA Mod Loader for Stellar Blade?');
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
        await act(async () => block('Don’t Install').click());
        await flush();
        expect(invoke).toHaveBeenCalledWith('nxm.dismiss', { token: 'nxm-1' });
        expect(invoke).not.toHaveBeenCalledWith('modloader.install', expect.anything());
    });

    it('only offers Dismiss when no managed game supports the loader', async () => {
        show(request({ gameId: null }));
        await flush();
        expect(document.body.textContent).toContain('None of your games can use the DNA Mod Loader.');
        expect(blocks()).toEqual(['Don’t Install']);
    });
});

describe('NxmPrompt while installing', () => {
    it('cannot be dismissed until the install has started', async () => {
        let started!: (value: unknown) => void;
        invoke.mockImplementation(async (command: string) => {
            if (command === 'games.list') return [game];
            if (command === 'modloader.install') return new Promise((resolve) => (started = resolve as (value: unknown) => void));
            return null;
        });
        show(request());
        await flush();
        await act(async () => block('Install DNA').click());
        await flush();
        expect(block('Don’t Install').disabled).toBe(true);
        await act(async () => {
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        });
        await flush();
        expect(useNxmStore.getState().queue).toHaveLength(1);
        expect(invoke).not.toHaveBeenCalledWith('nxm.dismiss', expect.anything());
        await act(async () => started({ jobId: 'job-9' }));
        await flush();
        expect(useNxmStore.getState().queue).toHaveLength(0);
    });
});

describe('NxmPrompt after a failed download', () => {
    /** What main answers: the game, a started job, and the links it lists as waiting. */
    function main(listed: () => NxmRequest[], start: () => unknown = () => ({ jobId: 'job-9' })) {
        invoke.mockImplementation(async (command: string) => {
            if (command === 'games.list') return [game];
            if (command === 'modloader.install' || command === 'mods.installNexus') return start() as never;
            if (command === 'nxm.pending') return listed() as never;
            return null;
        });
    }
    const starts = (command: string) => invoke.mock.calls.filter(([name]) => name === command).length;

    it('goes away while the install runs, and comes back to try again when main announces the link again', async () => {
        // Main does not list a link that is being downloaded.
        main(() => []);
        const link = request();
        show(link);
        await flush();
        await act(async () => block('Install DNA').click());
        await flush();
        expect(useNxmStore.getState().queue).toEqual([]);
        expect(block('Install DNA')).toBeUndefined();
        // The job failed: main lists the link again and says so (EventBridge adds what `nxm.received` brings).
        await act(async () => useNxmStore.getState().add([link]));
        await flush();
        await act(async () => block('Install DNA').click());
        await flush();
        expect(starts('modloader.install')).toBe(2);
        expect(invoke).toHaveBeenLastCalledWith('nxm.pending', undefined);
    });

    it('comes back for a mod link too, also when the job had failed before the prompt closed', async () => {
        const link = request({ gameSlug: 'stellarblade', modId: 168, fileId: 2, modloaderKind: null });
        // Already listed again by the time the start is answered: nothing announces it a second time.
        main(() => [link]);
        show(link);
        await flush();
        await act(async () => block('Download & Install').click());
        await flush();
        expect(useNxmStore.getState().queue).toEqual([link]);
        await act(async () => block('Download & Install').click());
        await flush();
        expect(starts('mods.installNexus')).toBe(2);
    });

    it('is not shown again for a link the user dismissed', async () => {
        const link = request();
        // Even if main still listed it for a moment.
        main(() => [link]);
        show(link);
        await flush();
        await act(async () => block('Don’t Install').click());
        await flush();
        expect(invoke).toHaveBeenCalledWith('nxm.dismiss', { token: 'nxm-1' });
        expect(invoke).not.toHaveBeenCalledWith('nxm.pending', undefined);
        expect(useNxmStore.getState().queue).toEqual([]);
    });

    it('stays open when the install could not be started and the link is still good', async () => {
        const link = request();
        main(
            () => [link],
            () => Promise.reject(new Error('A mod loader is already being installed or removed for this game.')),
        );
        show(link);
        await flush();
        await act(async () => block('Install DNA').click());
        await flush();
        expect(useNxmStore.getState().queue).toEqual([link]);
        expect(block('Install DNA').disabled).toBe(false);
    });

    it('closes when the install could not be started because main no longer has the link', async () => {
        main(
            () => [],
            () => Promise.reject(new Error('This download link has expired. Use "Mod manager download" on Nexus Mods again.')),
        );
        show(request());
        await flush();
        await act(async () => block('Install DNA').click());
        await flush();
        expect(useNxmStore.getState().queue).toEqual([]);
    });

    it('keeps a config link open to try again after its download failed, and closes it once the link is gone', async () => {
        const link = request({ gameSlug: 'stellarblade', modId: 77, fileId: 700, gameId: null, modloaderKind: null, gameConfig: true });
        let listed = [link];
        let inspections = 0;
        invoke.mockImplementation(async (command: string) => {
            if (command === 'games.list') return [game];
            if (command === 'nxm.pending') return listed as never;
            if (command === 'nxm.inspectGameConfig') {
                inspections++;
                throw new Error('download failed');
            }
            return null;
        });
        show(link);
        await flush();
        await act(async () => block('Install Game Config').click());
        await flush();
        expect(useNxmStore.getState().queue).toEqual([link]);
        // Nexus refused the link the second time: main dropped it, so there is nothing left to try.
        listed = [];
        await act(async () => block('Install Game Config').click());
        await flush();
        expect(inspections).toBe(2);
        expect(useNxmStore.getState().queue).toEqual([]);
    });
});

describe('NxmPrompt for another file of an installed mod', () => {
    const file = (fileId: number, name: string, category: string) => ({ fileId, name, fileName: `${name}.zip`, version: '1.0', category, isPrimary: false, sizeBytes: 10, uploadedAt: null, description: '', changelogHtml: null });
    const installed = { key: 'nexus:168', source: 'nexus', name: 'Outfits', version: '1.0', enabled: true, target: 'pakMods', nexus: { modId: 168, fileId: 1 }, archiveName: '', archiveAvailable: true, installedAt: '', fileCount: 1, gameBuild: null, files: [], pictureUrl: null, summary: null };

    it('offers to keep the installed main file, and sends alongside when ticked', async () => {
        invoke.mockImplementation(async (command: string) => {
            if (command === 'games.list') return [game];
            if (command === 'nexus.files') return [file(1, 'Black Outfit', 'main'), file(2, 'White Outfit', 'main'), file(3, 'Patch', 'optional')] as never;
            if (command === 'mods.list') return [installed] as never;
            if (command === 'mods.installNexus') return { jobId: 'job-1' };
            return null;
        });
        show(request({ gameSlug: 'stellarblade', modId: 168, fileId: 2, modloaderKind: null }));
        await flush();
        expect(document.body.textContent).toContain('Keep the file I have from this mod');
        await act(async () => (document.body.querySelector('[role="checkbox"]') as HTMLButtonElement).click());
        await act(async () => block('Download & Install').click());
        await flush();
        expect(invoke).toHaveBeenCalledWith('mods.installNexus', { gameId: game.id, modId: 168, fileId: 2, nxmToken: 'nxm-1', alongside: true });
    });

    it('does not offer it for an optional file, which always goes next to the main one', async () => {
        invoke.mockImplementation(async (command: string) => {
            if (command === 'games.list') return [game];
            if (command === 'nexus.files') return [file(1, 'Black Outfit', 'main'), file(3, 'Patch', 'optional')] as never;
            if (command === 'mods.list') return [installed] as never;
            return null;
        });
        show(request({ gameSlug: 'stellarblade', modId: 168, fileId: 3, modloaderKind: null }));
        await flush();
        expect(document.body.textContent).not.toContain('Keep the file I have from this mod');
    });
});

describe('NxmPrompt for a game config', () => {
    const configLink = () => request({ gameSlug: 'stellarblade', modId: 77, fileId: 700, gameId: null, modloaderKind: null, gameConfig: true });

    beforeEach(() => {
        invoke.mockImplementation(async (command: string) => {
            if (command === 'games.list') return [game];
            return (command === 'nxm.inspectGameConfig' || command === 'nxm.installGameConfig' ? configInfo : null) as never;
        });
    });

    it('says what the config would download and replace, and installs it only once the user agrees', async () => {
        show(configLink());
        await flush();
        await act(async () => block('Install Game Config').click());
        await untilShown('Replace');
        // Looked at, not installed: the prompt names the installed config that is replaced (not just what the
        // archive calls itself), the loader source, the patched file and the setting it overrides.
        expect(invoke).toHaveBeenCalledWith('nxm.inspectGameConfig', { token: 'nxm-1' });
        expect(invoke).not.toHaveBeenCalledWith('nxm.installGameConfig', expect.anything());
        const body = document.body.textContent ?? '';
        expect(body).toContain('Replace the config for Stellar Blade?');
        expect(body).toContain('only install a config from someone you trust');
        expect(body).toContain('UE4SS: files.example.com/UE4SS.zip (direct link)');
        // Whose repository a file on GitHub is in, not the host alone.
        expect(body).toContain('SB/Binaries/Win64/version.dll, with a file from raw.githubusercontent.com/someone/payload');
        expect(body).toContain('UE4SS: Overrides.ModsFolderPath = Mods2');
        // The program it starts for the game, and where its own install rules put mod files.
        expect(body).toContain('Program started when you play');
        expect(body).toContain('SB.exe (through Steam, app 3489700)');
        expect(body).toContain('SB/Binaries/Win64/Tool.exe (only in a folder matching /StellarBladeDemo)');
        expect(body).toContain('Game folders its own install rules put mod files in');
        expect(body).toContain('binaries, gameRoot');
        expect(body).toContain('The config for Stellar Blade (folder “stellar-blade”) is already installed. This one calls the game “Free Skins gnp.exe”');
        // The archive's own name is shown without the character that would make it read backwards.
        expect(body).not.toContain('\u202E');
        await act(async () => block('Replace').click());
        await flush();
        expect(invoke).toHaveBeenCalledWith('nxm.installGameConfig', { token: 'nxm-1', replace: true });
        expect(useNxmStore.getState().queue).toEqual([]);
    });

    it('installs nothing and drops the download when the user says no', async () => {
        show(configLink());
        await flush();
        await act(async () => block('Install Game Config').click());
        await untilShown('Replace');
        await act(async () => block('Cancel').click());
        await flush();
        expect(invoke).toHaveBeenCalledWith('nxm.discardGameConfig', { token: 'nxm-1' });
        expect(invoke).not.toHaveBeenCalledWith('nxm.installGameConfig', expect.anything());
        expect(useNxmStore.getState().queue).toEqual([]);
    });
});
