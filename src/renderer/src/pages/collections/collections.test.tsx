/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/collections/collections.test.tsx
*
* Tests for collections in the interface: the Collections page's first tab (the saved list, saving the mods as
* they are, sharing one as a file, loading one through the preview), the quick dialog on the
* Installed tab, and that both switch the same way: at once when the mods are installed, through
* the preview when something has to be installed.
*
*/
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import type { CollectionPlan, InstalledMod, ManagedGame, SavedCollection } from '@shared/types';
import { ConfirmHost } from '@/components/ui';
import { Toaster } from '@/components/ui/Toast';
import { createQueryClient } from '@/data';
import { en } from '@/i18n/locales/en';
import { act, cleanup, render } from '@/test/render';
import { CollectionsDialog } from '@/pages/mods/CollectionsDialog';
import { YourCollections } from './YourCollections';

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
    installedModCount: 3,
    enabledModCount: 2,
};

const mod = (key: string, enabled: boolean, nexus: InstalledMod['nexus']): InstalledMod => ({
    key, source: nexus ? 'nexus' : 'local', name: key, version: '1.0', enabled, target: 'pakMods', nexus,
    archiveName: 'a.zip', archiveAvailable: true, installedAt: '2025-01-01T00:00:00Z', fileCount: 1, gameBuild: null, files: [], pictureUrl: null, summary: null,
});
const installed = [mod('nexus:1', true, { modId: 1, fileId: 10 }), mod('nexus:2', false, { modId: 2, fileId: 20 }), mod('local:mine', true, null)];

const saved = (over: Partial<SavedCollection> & { name: string }): SavedCollection => {
    const { name, ...rest } = over;
    return { info: { name, description: '', author: '', version: '' }, loaders: [], savedAt: '2025-03-01T00:00:00Z', modCount: 3, enabledCount: 2, localCount: 0, shareCount: 3, active: false, ...rest };
};
const everyday = saved({ name: 'Everyday', active: true });
const coop = saved({ name: 'Co-op <b>Night</b>', info: { name: 'Co-op <b>Night</b>', description: 'For the Friday server.', author: 'PalFriend', version: '2.3' }, modCount: 12, enabledCount: 10, localCount: 2 });
const localOnly = saved({ name: 'Only Mine', modCount: 1, enabledCount: 1, localCount: 1, shareCount: 0 });

const plan: CollectionPlan = {
    planId: 'plan-9',
    gameId: game.id,
    title: 'Co-op <b>Night</b>',
    info: coop.info,
    loaders: [],
    canApply: true,
    items: [{ nexus: { modId: 7, fileId: 70 }, modKey: 'nexus:7', name: 'Missing Mod', version: '1.0', action: 'install', enabled: true, switch: null, blocked: null }],
};

type Args = Record<string, unknown> | undefined;
let collections: SavedCollection[];
let switchOutcome: unknown;
const copied: string[] = [];
const invoke = vi.fn(async (command: string, _args?: Args): Promise<unknown> => {
    switch (command) {
        case 'games.list':
            return [game];
        case 'mods.list':
            return installed;
        case 'mods.collections':
            return collections;
        case 'mods.saveCollection':
        case 'mods.deleteCollection':
            return collections;
        case 'mods.switchCollection':
            return switchOutcome;
        case 'mods.planCollection':
            return plan;
        case 'mods.exportCollection':
            return { json: '{"format":"ue-mod-hub.collection"}' };
        case 'mods.saveCollectionToFile':
            return true;
        case 'mods.applyPlan':
            return { jobId: 'job-1' };
        case 'nexus.state':
            return { hasKey: true, account: { userId: 1, name: 'DemoModder', isPremium: false, isSupporter: false, avatarUrl: null }, rateLimits: null };
        default:
            return null;
    }
});

beforeEach(() => {
    invoke.mockClear();
    copied.length = 0;
    collections = [coop, everyday, localOnly];
    switchOutcome = { switched: { switchedOn: 1, switchedOff: 2, failed: [], missing: 0, error: null } };
    (window as unknown as { api: unknown }).api = { invoke: async (command: string, args?: Args) => ({ ok: true, value: await invoke(command, args) }), on: () => () => undefined, pathForFile: () => '' };
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => void copied.push(text) } });
});
afterEach(cleanup);

async function flush() {
    for (let i = 0; i < 6; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}

function wrap(ui: ReactNode) {
    return (
        <QueryClientProvider client={createQueryClient()}>
            <MemoryRouter>
                {ui}
                <ConfirmHost />
                <Toaster />
            </MemoryRouter>
        </QueryClientProvider>
    );
}

const row = (name: string): HTMLElement => {
    const found = [...document.body.querySelectorAll('li')].find((li) => li.textContent?.includes(name));
    if (!found) throw new Error(`no row ${name}`);
    return found as HTMLElement;
};
const buttonIn = (scope: ParentNode, label: RegExp): HTMLButtonElement => {
    const found = [...scope.querySelectorAll('button')].find((b) => label.test(b.textContent ?? ''));
    if (!found) throw new Error(`no button ${label}`);
    return found;
};
const button = (label: RegExp) => buttonIn(document.body, label);
const toasts = () => [...document.body.querySelectorAll('[data-toast]')].map((el) => el.textContent ?? '');
const field = (label: string): HTMLInputElement | HTMLTextAreaElement => {
    const found = [...document.body.querySelectorAll('label')].find((l) => l.textContent === label);
    const control = found ? document.getElementById(found.htmlFor) : null;
    if (!control) throw new Error(`no field ${label}`);
    return control as HTMLInputElement | HTMLTextAreaElement;
};
/** Types into a controlled field the way React hears it. */
async function type(control: HTMLInputElement | HTMLTextAreaElement, value: string) {
    const proto = control instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    await act(async () => {
        Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(control, value);
        control.dispatchEvent(new Event('input', { bubbles: true }));
    });
}
const calls = (command: string) => invoke.mock.calls.filter(([name]) => name === command).map(([, args]) => args);

describe('Your Collections', () => {
    it('lists the saved collections with what they say about themselves, as plain text', async () => {
        render(wrap(<YourCollections game={game} />));
        await flush();
        const text = row('Co-op').textContent ?? '';
        expect(text).toContain('Co-op <b>Night</b>');
        expect(row('Co-op').querySelector('b')).toBeNull();
        expect(text).toContain('12 mods');
        expect(text).toContain('10 switched on');
        expect(text).toContain('by PalFriend');
        expect(text).toContain('v2.3');
        expect(text).toContain('2 local mods stay out of a file');
        expect(text).toContain('For the Friday server.');
        // The one in use says so, and cannot be switched to again.
        expect(row('Everyday').textContent).toContain('In use now');
        expect(buttonIn(row('Everyday'), /^Switch To$/).disabled).toBe(true);
    });

    it('switches at once when the collection’s mods are installed', async () => {
        render(wrap(<YourCollections game={game} />));
        await flush();
        await act(async () => buttonIn(row('Co-op'), /^Switch To$/).click());
        await flush();
        expect(calls('mods.switchCollection')).toEqual([{ gameId: game.id, name: 'Co-op <b>Night</b>' }]);
        expect(toasts().some((text) => text.includes('Switched to Co-op <b>Night</b>: 1 on, 2 off.'))).toBe(true);
        // No preview, nothing applied as a job.
        expect(document.body.querySelector('[role="dialog"]')).toBeNull();
        expect(calls('mods.applyPlan')).toEqual([]);
    });

    it('opens the preview instead when something has to be installed, and applies from there', async () => {
        switchOutcome = { plan };
        render(wrap(<YourCollections game={game} />));
        await flush();
        // The toast list outlives a test: only what this switch adds counts.
        const before = toasts().length;
        await act(async () => buttonIn(row('Co-op'), /^Switch To$/).click());
        await flush();
        const dialog = document.body.querySelector('[role="dialog"]');
        expect(dialog?.querySelector('[data-section="install"]')?.textContent).toContain('Missing Mod');
        expect(dialog?.querySelector('[data-section="about"]')?.textContent).toContain('by PalFriend');
        expect(toasts().length).toBe(before);
        await act(async () => button(/^Apply 1 change/).click());
        await flush();
        expect(calls('mods.applyPlan')).toEqual([{ planId: 'plan-9', removeUnlisted: false, skipBlocked: undefined }]);
    });

    it('says which mods could not be switched, and which are no longer installed', async () => {
        switchOutcome = { switched: { switchedOn: 0, switchedOff: 1, failed: ['Stuck Mod'], missing: 0, error: 'in use' } };
        render(wrap(<YourCollections game={game} />));
        await flush();
        await act(async () => buttonIn(row('Co-op'), /^Switch To$/).click());
        await flush();
        expect(toasts().some((text) => text.includes('Could not switch: Stuck Mod.'))).toBe(true);
        switchOutcome = { switched: { switchedOn: 1, switchedOff: 0, failed: [], missing: 2, error: null } };
        await act(async () => buttonIn(row('Co-op'), /^Switch To$/).click());
        await flush();
        expect(toasts().some((text) => text.includes('2 mods in it are no longer installed.'))).toBe(true);
    });

    it('saves a collection to a file or copies it, and offers neither for one with nothing from Nexus Mods', async () => {
        render(wrap(<YourCollections game={game} />));
        await flush();
        await act(async () => buttonIn(row('Co-op'), /^Save To File$/).click());
        await flush();
        expect(calls('mods.saveCollectionToFile')).toEqual([{ gameId: game.id, name: 'Co-op <b>Night</b>' }]);
        expect(toasts().some((text) => text.includes('Collection saved to a file'))).toBe(true);
        await act(async () => buttonIn(row('Co-op'), /^Copy$/).click());
        await flush();
        expect(copied).toEqual(['{"format":"ue-mod-hub.collection"}']);
        expect(toasts().some((text) => text.includes('Collection copied to the clipboard'))).toBe(true);
        expect(buttonIn(row('Only Mine'), /^Save To File$/).disabled).toBe(true);
        expect(buttonIn(row('Only Mine'), /^Copy$/).disabled).toBe(true);
    });

    it('deletes only after asking', async () => {
        render(wrap(<YourCollections game={game} />));
        await flush();
        await act(async () => buttonIn(row('Only Mine'), /^Delete$/).click());
        await flush();
        expect(calls('mods.deleteCollection')).toEqual([]);
        expect(document.body.textContent).toContain('Delete the Only Mine collection?');
        const confirmDialog = [...document.body.querySelectorAll('[role="alertdialog"], [role="dialog"]')].at(-1) as HTMLElement;
        await act(async () => buttonIn(confirmDialog, /^Delete$/).click());
        await flush();
        expect(calls('mods.deleteCollection')).toEqual([{ gameId: game.id, name: 'Only Mine' }]);
    });

    it('saves the mods as they are with a name, description, version and the Nexus account as author', async () => {
        render(wrap(<YourCollections game={game} />));
        await flush();
        const counts = document.body.querySelector('[data-testid="collection-counts"]')?.textContent ?? '';
        expect(counts).toContain('2 mods go in.');
        expect(counts).toContain('1 is switched off and stays out.');
        expect(counts).toContain('1 local mod stays out when you share it as a file');
        // Nothing to save without a name.
        expect(button(/^Save Collection/).disabled).toBe(true);
        expect((field('Author') as HTMLInputElement).value).toBe('DemoModder');
        expect((field('Version') as HTMLInputElement).value).toBe('1.0');

        await type(field('Name'), '  Weekend  ');
        await type(field('Description'), 'Two lines\nof text');
        await type(field('Version'), '2.0');
        await act(async () => button(/^Save Collection/).click());
        await flush();
        expect(calls('mods.saveCollection')).toEqual([{ gameId: game.id, info: { name: 'Weekend', description: 'Two lines\nof text', author: 'DemoModder', version: '2.0' } }]);
        expect(toasts().some((text) => text.includes('Saved the Weekend collection'))).toBe(true);
        // Ready for the next one; the author and version stay.
        expect((field('Name') as HTMLInputElement).value).toBe('');
        expect((field('Version') as HTMLInputElement).value).toBe('2.0');
    });

    it('lets the author be changed, and asks before saving over a collection of the same name', async () => {
        render(wrap(<YourCollections game={game} />));
        await flush();
        await type(field('Author'), 'Someone Else');
        await type(field('Name'), 'everyday');
        expect(button(/^Replace Collection/).textContent).toContain('Saves over the one with this name');
        await act(async () => button(/^Replace Collection/).click());
        await flush();
        expect(calls('mods.saveCollection')).toEqual([]);
        expect(document.body.textContent).toContain('Replace the everyday collection?');
        const confirmDialog = [...document.body.querySelectorAll('[role="alertdialog"], [role="dialog"]')].at(-1) as HTMLElement;
        await act(async () => buttonIn(confirmDialog, /^Replace$/).click());
        await flush();
        expect(calls('mods.saveCollection')).toEqual([{ gameId: game.id, info: { name: 'everyday', description: '', author: 'Someone Else', version: '1.0' } }]);
    });

    it('loads a collection from a file or pasted text into the preview, and lists it again once applied', async () => {
        render(wrap(<YourCollections game={game} />));
        await flush();
        expect(button(/^Preview Changes/).disabled).toBe(true);
        await act(async () => button(/^Open File/).click());
        await flush();
        expect(calls('mods.planCollection')).toEqual([{ gameId: game.id, source: { kind: 'file' } }]);
        expect(document.body.querySelector('[role="dialog"] [data-section="install"]')?.textContent).toContain('Missing Mod');
        const listed = calls('mods.collections').length;
        await act(async () => button(/^Apply 1 change/).click());
        await flush();
        expect(calls('mods.applyPlan')).toHaveLength(1);
        // The applied collection is kept among the game's: the list is asked for again.
        expect(calls('mods.collections').length).toBeGreaterThan(listed);

        await type(field('Collection'), '  {"format":"ue-mod-hub.collection"}  ');
        await act(async () => button(/^Preview Changes/).click());
        await flush();
        expect(calls('mods.planCollection')[1]).toEqual({ gameId: game.id, source: { kind: 'json', json: '{"format":"ue-mod-hub.collection"}' } });
    });

    it('says so when there are no collections yet', async () => {
        collections = [];
        render(wrap(<YourCollections game={game} />));
        await flush();
        expect(document.body.textContent).toContain('No collections yet');
    });
});

describe('Collections dialog on the Installed tab', () => {
    it('lists the same collections, without the sharing, and closes once switched', async () => {
        const onOpenChange = vi.fn();
        render(wrap(<CollectionsDialog game={game} open onOpenChange={onOpenChange} />));
        await flush();
        expect(document.body.textContent).toContain('Collections for Palworld');
        expect(row('Co-op').textContent).toContain('12 mods');
        expect(() => buttonIn(row('Co-op'), /^Save To File$/)).toThrow();
        await act(async () => buttonIn(row('Co-op'), /^Switch To$/).click());
        await flush();
        expect(calls('mods.switchCollection')).toEqual([{ gameId: game.id, name: 'Co-op <b>Night</b>' }]);
        expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('stays open when a mod could not be switched', async () => {
        switchOutcome = { switched: { switchedOn: 0, switchedOff: 0, failed: ['Stuck Mod'], missing: 0, error: 'in use' } };
        const onOpenChange = vi.fn();
        render(wrap(<CollectionsDialog game={game} open onOpenChange={onOpenChange} />));
        await flush();
        await act(async () => buttonIn(row('Co-op'), /^Switch To$/).click());
        await flush();
        expect(onOpenChange).not.toHaveBeenCalled();
    });

    it('shows the preview when a mod is missing, and closes when that is applied', async () => {
        switchOutcome = { plan };
        const onOpenChange = vi.fn();
        render(wrap(<CollectionsDialog game={game} open onOpenChange={onOpenChange} />));
        await flush();
        await act(async () => buttonIn(row('Co-op'), /^Switch To$/).click());
        await flush();
        expect(onOpenChange).not.toHaveBeenCalled();
        expect(document.body.querySelector('[data-section="install"]')?.textContent).toContain('Missing Mod');
        await act(async () => button(/^Apply 1 change/).click());
        await flush();
        expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('saves the mods as they are under a name', async () => {
        render(wrap(<CollectionsDialog game={game} open onOpenChange={() => undefined} />));
        await flush();
        expect(document.body.textContent).toContain('Save the 3 mods you have now as');
        expect(button(/^Save$/).disabled).toBe(true);
        await type(document.getElementById('collection-name') as HTMLInputElement, 'Quick One');
        await act(async () => button(/^Save$/).click());
        await flush();
        expect(calls('mods.saveCollection')).toEqual([{ gameId: game.id, info: { name: 'Quick One' } }]);
        // The rest is done on the Collections page.
        expect([...document.body.querySelectorAll('a')].find((a) => a.textContent === 'Manage Collections')?.getAttribute('href')).toBe('/collections');
    });
});

describe('the words the app uses', () => {
    it('calls them collections everywhere: no profiles, no mod lists', () => {
        const texts: string[] = [];
        const walk = (value: unknown): void => {
            if (typeof value === 'string') texts.push(value);
            else if (value && typeof value === 'object') Object.values(value).forEach(walk);
        };
        walk(en);
        // "DNA profile" is a file of the DNA mod loader, not a set of mods.
        const stale = texts.filter((text) => /\bmod ?lists?\b/i.test(text) || (/\bprofiles?\b/i.test(text) && !/DNA|loader/i.test(text)));
        expect(stale).toEqual([]);
        expect(en.nav.collections).toBe('Collections');
        expect(en.collections.tabs.yours).toBe('Your Collections');
        expect(en.play.loadCollection.title).toBe('Load A Collection');
        expect(en.activity.kinds.modlist).toBe('Collection');
    });
});
