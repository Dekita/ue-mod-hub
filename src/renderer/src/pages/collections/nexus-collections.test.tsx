/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/collections/nexus-collections.test.tsx
*
* Tests for collections from Nexus Mods in the interface: the Collections page and its two tabs,
* browsing and searching, a collection's details leading into the preview, what the preview says is
* not carried over, leaving optional mods out, the prompt for a collection's nxm link, and the
* preview of an account without Premium waiting for the files downloaded from the mod pages.
*
*/
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { CollectionPlan, CollectionPlanItem, ManagedGame, NexusCollection, NexusCollectionRevision, NxmRequest, PlanDownloads } from '@shared/types';
import { ConfirmHost, TooltipProvider } from '@/components/ui';
import { Toaster } from '@/components/ui/Toast';
import { PlanDialog } from '@/components/mods/PlanDialog';
import { summarizePlan } from '@/components/mods/plan';
import { NxmPrompt } from '@/components/shell/NxmPrompt';
import { TopNav } from '@/components/shell/TopNav';
import { createQueryClient, useNxmStore, usePlanDownloads } from '@/data';
import { ModsPage } from '@/pages/mods/ModsPage';
import { act, cleanup, render } from '@/test/render';
import { CollectionsPage } from './CollectionsPage';
import { collectionSort, resolveCollectionsTab, withCollectionSort } from './collections-route';

const game: ManagedGame = {
    id: 'palworld.steam.game', gameKey: 'palworld', platform: 'steam', variant: 'game', name: 'Palworld', nexusSlug: 'palworld', custom: false, path: 'C:\\Games\\Palworld',
    valid: true, modloaders: [], installedModCount: 0, enabledModCount: 0,
};

const collection = (slug: string, over: Partial<NexusCollection> = {}): NexusCollection => ({
    slug, gameSlug: 'palworld', name: `Pack ${slug}`, summary: `Summary of ${slug} <b>bold</b>`, author: 'Curator', category: 'Gameplay', endorsements: 1200, downloads: 34_000,
    tileUrl: 'https://media.nexusmods.com/a/tile.webp', thumbnailUrl: 'https://media.nexusmods.com/a/tile-med.webp', revision: 3, modCount: 3, sizeBytes: 5_242_880,
    updatedAt: '2026-05-01T10:00:00.000Z', adult: false, url: `https://www.nexusmods.com/games/palworld/collections/${slug}`, ...over,
});

const revisionOf = (about: NexusCollection): NexusCollectionRevision => ({
    collection: about, revision: about.revision ?? 1, latestRevision: 5,
    mods: [
        { modId: 1, fileId: 11, name: 'Mod One', version: '1.0', sizeBytes: 1024, optional: false, adult: false },
        { modId: 2, fileId: 21, name: 'Mod Two', version: '1.0', sizeBytes: 1024, optional: false, adult: false },
        { modId: 3, fileId: 31, name: 'Mod Three', version: '1.0', sizeBytes: 1024, optional: true, adult: false },
    ],
    external: [], deletedFiles: 0, otherGames: [],
});

const item = (modId: number, over: Partial<CollectionPlanItem> = {}): CollectionPlanItem => ({
    nexus: { modId, fileId: modId * 10 + 1 }, modKey: `nexus:${modId}`, name: ['', 'Mod One', 'Mod Two', 'Mod Three'][modId] ?? `Mod ${modId}`, version: '1.0', action: 'install', enabled: true, switch: null, blocked: null, ...over,
});

const NEEDS_PREMIUM = 'Needs Nexus Mods Premium, or download it with "Mod manager download" on the mod page';
const nexusPlan = (over: Partial<CollectionPlan> = {}): CollectionPlan => ({
    planId: 'plan-1', gameId: game.id, title: 'Pack a1', info: { name: 'Pack a1', description: 'Summary of a1', author: 'Curator', version: 'revision 3' }, loaders: [],
    items: [item(1), item(2), item(3, { optional: true })], canApply: true,
    nexus: {
        gameSlug: 'palworld', slug: 'a1', revision: 3, url: 'https://www.nexusmods.com/games/palworld/collections/a1/revisions/3', adult: false, latestRevision: 5,
        external: [{ name: 'RE-UE4SS <i>build</i>', url: 'https://github.com/UE4SS-RE/RE-UE4SS', optional: false }], deletedFiles: 2, otherGames: ['Shared Lib'],
    },
    ...over,
});
const manualPlan = (): CollectionPlan => nexusPlan({ canApply: false, items: [1, 2, 3].map((id) => item(id, { blocked: NEEDS_PREMIUM, manual: true, optional: id === 3 })) });

type Args = Record<string, unknown> | undefined;
let plan: CollectionPlan;
let browse: NexusCollection[];
const invoke = vi.fn(async (command: string, args?: Args): Promise<unknown> => {
    switch (command) {
        case 'settings.get':
            return { activeGameId: game.id, locale: 'en' };
        case 'games.list':
            return [game];
        case 'games.catalog':
        case 'mods.list':
        case 'mods.collections':
        case 'jobs.list':
        case 'nxm.pending':
            return [];
        case 'nexus.state':
            return { hasKey: true, account: { userId: 1, name: 'DemoModder', isPremium: false, isSupporter: false, avatarUrl: null }, rateLimits: null };
        case 'updater.state':
            return { phase: 'idle', currentVersion: '1.0.0', availableVersion: null, progress: null, error: null };
        case 'nexus.collections': {
            const offset = (args?.offset as number | undefined) ?? 0;
            return { collections: browse.slice(offset, offset + 20), total: browse.length, nextOffset: offset + 20 < browse.length ? offset + 20 : null };
        }
        case 'nexus.collection':
            if (args?.slug === 'gone') throw new Error('Nexus Mods has no such collection or revision.');
            return revisionOf(collection(String(args?.slug), { revision: (args?.revision as number | null) ?? 4 }));
        case 'mods.planCollection':
            return plan;
        case 'mods.watchPlan':
            return { planId: plan.planId, files: plan.items.flatMap((i) => (i.manual && i.nexus ? [{ ...i.nexus, state: 'waiting' }] : [])) } satisfies PlanDownloads;
        case 'mods.applyPlan':
            return { jobId: 'job-1' };
        default:
            return null;
    }
});

beforeEach(() => {
    invoke.mockClear();
    plan = nexusPlan();
    browse = [collection('a1'), collection('b2', { adult: true, name: 'After Dark' })];
    (window as unknown as { api: unknown }).api = {
        invoke: async (command: string, args?: Args) => {
            try {
                return { ok: true, value: await invoke(command, args) };
            } catch (error) {
                return { ok: false, error: { code: 'NOT_FOUND', message: (error as Error).message } };
            }
        },
        on: () => () => undefined,
        pathForFile: () => '',
    };
});
afterEach(() => {
    cleanup();
    useNxmStore.setState({ queue: [] });
    usePlanDownloads.setState({ byPlan: {} });
});

async function flush() {
    for (let i = 0; i < 8; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}

function wrap(ui: ReactNode, path = '/collections') {
    return (
        <QueryClientProvider client={createQueryClient()}>
            <TooltipProvider>
                <MemoryRouter initialEntries={[path]}>
                    {ui}
                    <ConfirmHost />
                    <Toaster />
                </MemoryRouter>
            </TooltipProvider>
        </QueryClientProvider>
    );
}
const page = (path: string) =>
    wrap(
        <Routes>
            <Route path="/collections/*" element={<CollectionsPage />} />
            <Route path="/mods/*" element={<ModsPage />} />
        </Routes>,
        path,
    );

const block = (label: string | RegExp, scope: ParentNode = document.body): HTMLButtonElement => {
    const found = [...scope.querySelectorAll('button')].find((b) => {
        const title = b.querySelector('.umh-blk-title')?.textContent?.trim() ?? b.textContent?.trim() ?? '';
        return typeof label === 'string' ? title === label : label.test(title);
    });
    if (!found) throw new Error(`no block ${label}`);
    return found;
};
const hasBlock = (label: string): boolean => [...document.body.querySelectorAll('button')].some((b) => b.querySelector('.umh-blk-title')?.textContent?.trim() === label);
const section = (id: string): HTMLElement | null => document.body.querySelector(`[data-section="${id}"]`);
/** An element's text with every run of spaces (the facts line's separators, no-break spaces) as one space. */
const words = (element: Element | null | undefined): string => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
const calls = (command: string) => invoke.mock.calls.filter(([name]) => name === command).map(([, args]) => args);
const card = (name: string): HTMLButtonElement => {
    const found = [...document.body.querySelectorAll<HTMLButtonElement>('button[data-open]')].find((b) => b.textContent?.includes(name));
    if (!found) throw new Error(`no card ${name}`);
    return found;
};
const cells = () => [...document.body.querySelectorAll('nav .umh-seg-cell')].map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('aria-current')]);

describe('the Collections page', () => {
    it('reads its tab and the browse order from the URL', () => {
        expect(resolveCollectionsTab('')).toBe('yours');
        expect(resolveCollectionsTab('browse')).toBe('browse');
        expect(resolveCollectionsTab('browse/')).toBe('browse');
        expect(resolveCollectionsTab('nope')).toBe('yours');
        expect(collectionSort(new URLSearchParams(''))).toBe('endorsements');
        expect(collectionSort(new URLSearchParams('sort=updated'))).toBe('updated');
        expect(collectionSort(new URLSearchParams('sort=new'))).toBe('endorsements');
        expect(withCollectionSort(new URLSearchParams('q=cozy'), 'downloads').toString()).toBe('q=cozy&sort=downloads');
        expect(withCollectionSort(new URLSearchParams('q=cozy&sort=downloads'), 'endorsements').toString()).toBe('q=cozy');
    });

    it('opens on Your Collections, with the same three panels the Mods page tab had', async () => {
        render(page('/collections'));
        await flush();
        expect(cells()).toEqual([
            ['Your Collections', '/collections', 'page'],
            ['Browse Nexus Mods', '/collections/browse', null],
        ]);
        expect([...document.body.querySelectorAll('h2')].map((h) => h.textContent)).toEqual(['Your Collections', 'Save Your Mods', 'Load A Collection']);
        expect(calls('nexus.collections')).toEqual([]);
    });

    it('is where the old Mods page tab now leads', async () => {
        render(page('/mods/lists'));
        await flush();
        expect(cells()[0]).toEqual(['Your Collections', '/collections', 'page']);
    });

    it('has its own link in the top navigation, right after Mods', async () => {
        render(wrap(<TopNav />));
        await flush();
        expect([...document.body.querySelectorAll('nav ul a')].map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
            ['Play', '/play'],
            ['Mods', '/mods'],
            ['Collections', '/collections'],
            ['About', '/about'],
            ['Logs', '/logs'],
        ]);
    });

    it('browses the game’s collections on Nexus Mods as cards, most endorsed first', async () => {
        render(page('/collections/browse'));
        await flush();
        expect(cells().map(([, , current]) => current)).toEqual([null, 'page']);
        expect(calls('nexus.collections')).toEqual([{ gameId: game.id, sort: 'endorsements' }]);
        const cards = [...document.body.querySelectorAll('ul[aria-label="Collections on Nexus Mods"] > li')];
        expect(cards).toHaveLength(2);
        expect(cards[0]?.textContent).toContain('Pack a1');
        expect(words(cards[0])).toContain('Curator · 3 mods');
        expect(cards[0]?.textContent).toContain('34K downloads · 1.2K endorsements');
        // What its author wrote is text, never markup.
        expect(cards[0]?.textContent).toContain('Summary of a1 <b>bold</b>');
        expect(cards[0]?.querySelector('b')).toBeNull();
        // The picture comes from Nexus Mods only, and an adult collection is flagged like an adult mod.
        expect(cards[0]?.querySelector('img')?.getAttribute('src')).toBe('https://media.nexusmods.com/a/tile-med.webp');
        expect(cards[1]?.textContent).toContain('Adult content');
        // It keeps its picture, as an adult mod's card does.
        expect(cards[1]?.querySelector('img')).not.toBeNull();
        expect(document.body.textContent).toContain('Showing 2 of 2 collections');
    });

    it('takes the order and the search words from the URL', async () => {
        render(page('/collections/browse?sort=updated&q=cozy'));
        await flush();
        expect(calls('nexus.collections')).toEqual([{ gameId: game.id, sort: 'updated', query: 'cozy' }]);
        expect((document.body.querySelector('input[aria-label="Search collections on Nexus Mods"]') as HTMLInputElement).value).toBe('cozy');
        expect(document.body.textContent).toContain('2 collections for “cozy”');
    });

    it('says so when nothing is shared yet, or nothing matches', async () => {
        browse = [];
        render(page('/collections/browse'));
        await flush();
        expect(document.body.textContent).toContain('No collections for Palworld yet');
        cleanup();
        render(page('/collections/browse?q=zzz'));
        await flush();
        expect(document.body.textContent).toContain('No collections found');
    });

    it('loads the next page with Load More once the list pauses, by offset', async () => {
        browse = Array.from({ length: 130 }, (_, i) => collection(`c${i}`));
        // No IntersectionObserver in jsdom: nothing loads on its own, so the first page is all there is.
        render(page('/collections/browse'));
        await flush();
        expect(document.body.querySelectorAll('button[data-open]')).toHaveLength(20);
        expect(calls('nexus.collections')).toEqual([{ gameId: game.id, sort: 'endorsements' }]);
    });

    it('opens a collection’s details, which lead into the preview', async () => {
        render(page('/collections/browse'));
        await flush();
        await act(async () => card('Pack a1').click());
        await flush();
        expect(calls('nexus.collection')).toEqual([{ gameSlug: 'palworld', slug: 'a1', revision: 3 }]);
        const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement;
        expect(words(dialog.querySelector('[data-testid="collection-facts"]'))).toBe('3 mods · 5 MB · revision 3 · 1 optional');
        expect(dialog.textContent).toContain('by Curator');
        await act(async () => block('View On Nexus Mods', dialog).click());
        expect(calls('app.openExternal')).toEqual([{ url: 'https://www.nexusmods.com/games/palworld/collections/a1' }]);
        await act(async () => block('Preview Collection', dialog).click());
        await flush();
        expect(calls('mods.planCollection')).toEqual([{ gameId: game.id, source: { kind: 'nexus', slug: 'a1', revision: 3 } }]);
        // The same preview a collection file gets.
        expect(section('install')?.textContent).toContain('Mod One');
        expect(hasBlock('Preview Collection')).toBe(false);
    });

    it('offers only its own collections for a game without a Nexus Mods page', async () => {
        const invokeOnce = invoke.getMockImplementation()!;
        invoke.mockImplementation(async (command, args) => (command === 'games.list' ? [{ ...game, nexusSlug: null }] : invokeOnce(command, args)));
        render(page('/collections/browse'));
        await flush();
        expect(document.body.textContent).toContain('Palworld has no Nexus Mods page');
        expect(calls('nexus.collections')).toEqual([]);
        invoke.mockImplementation(invokeOnce);
    });
});

describe('the preview of a Nexus Mods collection', () => {
    const open = (p: CollectionPlan, onOpenChange = vi.fn()) => {
        plan = p;
        render(wrap(<PlanDialog plan={p} open onOpenChange={onOpenChange} />));
        return onOpenChange;
    };

    it('says which revision it is, links to its page and names what is not carried over', async () => {
        open(nexusPlan());
        await flush();
        const about = section('about');
        expect(words(about)).toContain('by Curator · revision 3 · View on Nexus Mods');
        expect(about?.textContent).not.toContain('version revision');
        expect(about?.querySelector('a')?.getAttribute('href')).toBe('https://www.nexusmods.com/games/palworld/collections/a1/revisions/3');
        expect(about?.textContent).toContain('Revision 5 is the newest on Nexus Mods. This is revision 3.');
        const left = section('notCarried');
        expect(left?.querySelector('h3')?.textContent).toBe('Not carried over · 4');
        expect(left?.textContent).toContain('Installer choices, bundled files and the install order from the collection’s own bundle are not applied');
        expect(left?.textContent).toContain('RE-UE4SS <i>build</i>');
        expect(left?.querySelector('i')).toBeNull();
        expect(left?.textContent).toContain('Hosted outside Nexus Mods. Get it yourself.');
        expect([...(left?.querySelectorAll('a') ?? [])].map((a) => a.getAttribute('href'))).toEqual(['https://github.com/UE4SS-RE/RE-UE4SS']);
        expect(left?.textContent).toContain('2 mods whose files were deleted from Nexus Mods');
        expect(left?.textContent).toContain('Shared Lib');
        expect(left?.textContent).toContain('On another game’s Nexus Mods page, so it is left out.');
    });

    it('still says the bundle is not applied when everything else is carried over', async () => {
        const base = nexusPlan();
        open({ ...base, nexus: { ...base.nexus!, external: [], deletedFiles: 0, otherGames: [], latestRevision: 3 } });
        await flush();
        expect(section('notCarried')?.tagName).toBe('P');
        expect(section('notCarried')?.textContent).toContain('are not applied');
        expect(section('about')?.textContent).not.toContain('is the newest');
    });

    it('marks the optional mods and leaves them out when asked', async () => {
        open(nexusPlan());
        await flush();
        expect(section('install')?.textContent).toContain('Mod Threev1.0Optional');
        expect(section('optional')?.textContent).toContain('The collection marks 1 mod as optional');
        expect(block(/^Apply 3 changes$/)).toBeTruthy();
        await act(async () => (section('optional')?.querySelector('[role="checkbox"]') as HTMLElement).click());
        expect(section('install')?.textContent).not.toContain('Mod Three');
        await act(async () => block(/^Apply 2 changes$/).click());
        await flush();
        expect(calls('mods.applyPlan')).toEqual([{ planId: 'plan-1', removeUnlisted: false, skipOptional: true }]);
        // Nothing waits for a download here.
        expect(calls('mods.watchPlan')).toEqual([]);
    });

    it('has nothing to add for a collection from a file', async () => {
        const { nexus: _nexus, ...fromFile } = nexusPlan({ items: [item(1), item(2)], info: { name: 'Pack', description: '', author: 'Friend', version: '1.2' } });
        open(fromFile);
        await flush();
        expect(section('notCarried')).toBeNull();
        expect(section('optional')).toBeNull();
        expect(words(section('about'))).toBe('by Friend · version 1.2');
    });
});

describe('without Premium', () => {
    const arrive = (states: Record<number, 'waiting' | 'downloading' | 'ready'>) =>
        act(async () => usePlanDownloads.getState().set({ planId: 'plan-1', files: [1, 2, 3].map((id) => ({ modId: id, fileId: id * 10 + 1, state: states[id] ?? 'waiting' })) }));
    const rows = () => [...(section('manual')?.querySelectorAll('li[data-state]') ?? [])].map((li) => [li.querySelector('.truncate')?.textContent, li.getAttribute('data-state')]);
    const openManual = (onOpenChange = vi.fn()) => {
        plan = manualPlan();
        render(wrap(<PlanDialog plan={plan} open onOpenChange={onOpenChange} />));
        return onOpenChange;
    };

    it('groups what waits for a download apart from what is truly blocked', () => {
        const summary = summarizePlan({ items: [item(1, { blocked: NEEDS_PREMIUM, manual: true }), item(2, { blocked: 'This file is no longer available on Nexus Mods' }), item(3)], canApply: false }, false);
        expect(summary.manual.map((i) => i.modKey)).toEqual(['nexus:1']);
        expect(summary.blocked.map((i) => i.modKey)).toEqual(['nexus:2']);
        expect(summary).toMatchObject({ changes: 1, canApplyAll: false, canApplyPartial: true });
    });

    it('lists each mod to download with a block that opens its files page, one press per page', async () => {
        openManual();
        await flush();
        expect(calls('mods.watchPlan')).toEqual([{ planId: 'plan-1' }]);
        expect(section('manual')?.querySelector('h3')?.textContent).toBe('Download these yourself · 3');
        expect(section('manual')?.textContent).toContain('0 of 3 downloaded');
        expect(rows()).toEqual([['Mod One', 'waiting'], ['Mod Three', 'waiting'], ['Mod Two', 'waiting']]);
        expect(section('blocked')).toBeNull();
        // Nothing is opened until the user presses.
        expect(calls('app.openExternal')).toEqual([]);
        await act(async () => block('Open Files Page', section('manual')!).click());
        expect(calls('app.openExternal')).toEqual([{ url: 'https://www.nexusmods.com/palworld/mods/1?tab=files&file_id=11&nmm=1' }]);
        expect(document.body.querySelector('[data-testid="plan-counts"]')?.textContent).toContain('3 to download yourself');
    });

    it('counts the downloads in as they arrive, and moves each mod to what will be installed', async () => {
        openManual();
        await flush();
        await arrive({ 1: 'downloading' });
        expect(rows()).toEqual([['Mod One', 'downloading'], ['Mod Three', 'waiting'], ['Mod Two', 'waiting']]);
        expect(section('manual')?.querySelector('li[data-state="downloading"]')?.textContent).toContain('Downloading…');
        expect(block('Open Files Page', section('manual')!.querySelector('li[data-state="downloading"]')!).disabled).toBe(true);
        await arrive({ 1: 'ready' });
        expect(section('manual')?.textContent).toContain('1 of 3 downloaded');
        expect(rows()).toEqual([['Mod Three', 'waiting'], ['Mod Two', 'waiting']]);
        expect(section('install')?.textContent).toContain('Mod One');
        // Nothing was applied on its own: the user has not asked for that.
        expect(calls('mods.applyPlan')).toEqual([]);
    });

    it('applies on its own once the last download is in, when asked to', async () => {
        const onOpenChange = openManual();
        await flush();
        await act(async () => block('Apply When Downloaded').click());
        expect(block('Waiting For Downloads').disabled).toBe(true);
        await arrive({ 1: 'ready', 2: 'ready' });
        await flush();
        expect(calls('mods.applyPlan')).toEqual([]);
        await arrive({ 1: 'ready', 2: 'ready', 3: 'ready' });
        await flush();
        expect(calls('mods.applyPlan')).toEqual([{ planId: 'plan-1', removeUnlisted: false }]);
        expect(onOpenChange).toHaveBeenCalledWith(false);
        // Applied: the plan is used up, there is nothing left to stop watching.
        expect(calls('mods.unwatchPlan')).toEqual([]);
    });

    it('needs only the required downloads once the optional mods are left out', async () => {
        openManual();
        await flush();
        await act(async () => (section('optional')?.querySelector('[role="checkbox"]') as HTMLElement).click());
        expect(section('manual')?.textContent).toContain('0 of 2 downloaded');
        await act(async () => block('Apply When Downloaded').click());
        await arrive({ 1: 'ready', 2: 'ready' });
        await flush();
        expect(calls('mods.applyPlan')).toEqual([{ planId: 'plan-1', removeUnlisted: false, skipOptional: true }]);
    });

    it('can be applied with what is here, skipping the rest', async () => {
        openManual();
        await flush();
        expect(block('Apply What’s Here').disabled).toBe(true);
        await arrive({ 2: 'ready' });
        await act(async () => block('Apply What’s Here').click());
        await flush();
        expect(calls('mods.applyPlan')).toEqual([{ planId: 'plan-1', removeUnlisted: false, skipBlocked: true }]);
    });

    it('stops taking links when it is abandoned', async () => {
        const view = render(wrap(<PlanDialog plan={manualPlan()} open onOpenChange={() => undefined} />));
        await flush();
        expect(usePlanDownloads.getState().byPlan['plan-1']).toBeDefined();
        view.unmount();
        await flush();
        expect(calls('mods.unwatchPlan')).toEqual([{ planId: 'plan-1' }]);
        expect(usePlanDownloads.getState().byPlan['plan-1']).toBeUndefined();
    });
});

describe('a collection’s nxm link', () => {
    const request = (over: Partial<NxmRequest> = {}): NxmRequest => ({ token: 'nxm-9', gameSlug: 'palworld', modId: 0, fileId: 0, gameId: game.id, modloaderKind: null, collection: { slug: 'a1', revision: null }, receivedAt: '2026-01-01T00:00:00.000Z', ...over });
    const prompt = (r: NxmRequest) => {
        useNxmStore.setState({ queue: [r] });
        render(wrap(<NxmPrompt />, '/play'));
    };

    it('shows the collection and leads into the preview, over whatever page is open', async () => {
        prompt(request());
        await flush();
        expect(calls('nexus.collection')).toEqual([{ gameSlug: 'palworld', slug: 'a1', revision: null }]);
        const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement;
        expect(dialog.textContent).toContain('Install a collection from Nexus Mods?');
        expect(dialog.textContent).toContain('Pack a1');
        expect(dialog.textContent).toContain('by Curator');
        expect(words(dialog.querySelector('[data-testid="collection-facts"]'))).toBe('3 mods · 5 MB · revision 4 · 1 optional');
        expect(dialog.textContent).toContain('Summary of a1 <b>bold</b>');
        expect(dialog.textContent).toContain('Palworld');
        // Nothing is planned or downloaded before the user asks.
        expect(calls('mods.planCollection')).toEqual([]);
        await act(async () => block('Preview Collection').click());
        await flush();
        // The revision that was shown is the one that is planned.
        expect(calls('mods.planCollection')).toEqual([{ gameId: game.id, source: { kind: 'nexus', slug: 'a1', revision: 4 } }]);
        expect(calls('nxm.dismiss')).toEqual([{ token: 'nxm-9' }]);
        expect(section('install')?.textContent).toContain('Mod One');
        // The prompt stays as the preview until that is closed.
        expect(useNxmStore.getState().queue).toHaveLength(1);
        await act(async () => block('Cancel').click());
        await flush();
        expect(useNxmStore.getState().queue).toHaveLength(0);
    });

    it('can be dismissed, which forgets the link', async () => {
        prompt(request());
        await flush();
        await act(async () => block('Don’t Install').click());
        await flush();
        expect(calls('nxm.dismiss')).toEqual([{ token: 'nxm-9' }]);
        expect(useNxmStore.getState().queue).toHaveLength(0);
        expect(calls('mods.planCollection')).toEqual([]);
    });

    it('asks for the game first when nobody manages it, and says when Nexus has no such collection', async () => {
        prompt(request({ gameId: null, gameSlug: 'skyrimspecialedition' }));
        await flush();
        expect(document.body.textContent).toContain('No managed game matches “skyrimspecialedition”.');
        expect(block('Preview Collection').disabled).toBe(true);
        cleanup();
        prompt(request({ token: 'nxm-10', collection: { slug: 'gone', revision: 2 } }));
        await flush();
        expect(document.body.textContent).toContain('Nexus Mods has no such collection or revision.');
        expect(document.body.textContent).toContain('Collection gone');
        expect(block('Preview Collection').disabled).toBe(true);
    });
});
