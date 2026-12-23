/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/publish-collection.test.tsx
*
* Tests for publishing a collection from its row: what the confirm dialog says before anything is
* sent, that nothing starts without a yes, the row of a collection that is already on Nexus Mods,
* the row while its publish runs, and the message with the collection's page once it is done.
*
*/
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { CollectionPublishPreview, Job, ManagedGame, SavedCollection } from '@shared/types';
import { ConfirmHost } from '@/components/ui';
import { Toaster } from '@/components/ui/Toast';
import { createQueryClient, queryKeys } from '@/data';
import { act, cleanup, render } from '@/test/render';
import { CollectionList } from './CollectionList';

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

const saved = (name: string, over: Partial<SavedCollection> = {}): SavedCollection => ({
    info: { name, description: 'For Fridays.', author: 'Dekita', version: '1.0' },
    loaders: [],
    savedAt: '2025-03-01T00:00:00Z',
    modCount: 4,
    enabledCount: 3,
    localCount: 1,
    shareCount: 3,
    active: false,
    ...over,
});
const URL = 'https://www.nexusmods.com/games/palworld/collections/abc123';
const fresh = saved('Co-op Night');
const live = saved('Vanilla Plus', { published: { revision: 3, url: URL } });
const localOnly = saved('Only Mine', { shareCount: 0, localCount: 4 });

const previewOf = (over: Partial<CollectionPublishPreview> = {}): CollectionPublishPreview => ({ name: 'Co-op Night', account: 'Dekita', modCount: 3, offCount: 1, localCount: 1, unknownCount: 0, gone: [], adult: false, published: null, ...over });

const job = (over: Partial<Job>): Job => ({
    id: 'job-1',
    kind: 'publish',
    subject: { kind: 'collection', gameId: game.id, name: 'Co-op Night' },
    title: 'Publish collection: Co-op Night',
    gameId: game.id,
    state: 'running',
    progress: 0.4,
    detail: 'Uploading to Nexus Mods',
    cancellable: true,
    error: null,
    log: [],
    notices: [],
    question: null,
    createdAt: '2025-03-02T00:00:00Z',
    finishedAt: null,
    ...over,
});

type Args = Record<string, unknown> | undefined;
let collections: SavedCollection[];
let preview: CollectionPublishPreview | Error;
let jobs: Job[];
let client: QueryClient;
const invoke = vi.fn(async (command: string, _args?: Args): Promise<unknown> => {
    switch (command) {
        case 'mods.collections':
            return collections;
        case 'mods.publishPreview':
            if (preview instanceof Error) throw preview;
            return preview;
        case 'mods.publishCollection':
            return { jobId: 'job-1' };
        case 'jobs.list':
            return jobs;
        default:
            return null;
    }
});

beforeEach(() => {
    invoke.mockClear();
    collections = [fresh, live, localOnly];
    preview = previewOf();
    jobs = [];
    client = createQueryClient();
    (window as unknown as { api: unknown }).api = {
        invoke: async (command: string, args?: Args) => {
            try {
                return { ok: true, value: await invoke(command, args) };
            } catch (error) {
                return { ok: false, error: { code: 'INVALID_ARGS', message: (error as Error).message } };
            }
        },
        on: () => () => undefined,
        pathForFile: () => '',
    };
});
// The confirm queue outlives a test: a dialog left open is answered with Cancel before the next one.
afterEach(async () => {
    for (let open = document.body.querySelector('[role="dialog"]'); open; open = document.body.querySelector('[role="dialog"]')) {
        const cancel = [...open.querySelectorAll('button')].find((b) => b.textContent === 'Cancel');
        if (!cancel) break;
        await act(async () => cancel.click());
    }
    cleanup();
});

async function flush() {
    for (let i = 0; i < 8; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}

function show() {
    render(
        <QueryClientProvider client={client}>
            <MemoryRouter>
                <CollectionList game={game} share />
                <ConfirmHost />
                <Toaster />
            </MemoryRouter>
        </QueryClientProvider>,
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
const dialog = (): HTMLElement => {
    const found = document.body.querySelector('[role="dialog"]');
    if (!found) throw new Error('no dialog');
    return found as HTMLElement;
};
const toasts = () => [...document.body.querySelectorAll('[data-toast]')].map((el) => el.textContent ?? '');
const calls = (command: string) => invoke.mock.calls.filter(([name]) => name === command).map(([, args]) => args);
const click = async (target: HTMLElement) => {
    await act(async () => target.click());
    await flush();
};
const setJobs = async (next: Job[]) => {
    jobs = next;
    await act(async () => void client.setQueryData(queryKeys.command('jobs.list'), next));
    await flush();
};

describe('publishing a collection from its row', () => {
    it('offers Publish on a row, and not for a collection with nothing from Nexus Mods', async () => {
        show();
        await flush();
        expect(buttonIn(row('Co-op Night'), /^Publish$/).disabled).toBe(false);
        expect(buttonIn(row('Only Mine'), /^Publish$/).disabled).toBe(true);
        expect(row('Co-op Night').textContent).not.toContain('on Nexus Mods');
    });

    it('says what will happen before anything is sent, and sends nothing on Cancel', async () => {
        show();
        await flush();
        await click(buttonIn(row('Co-op Night'), /^Publish$/));
        expect(calls('mods.publishPreview')).toEqual([{ gameId: game.id, name: 'Co-op Night' }]);

        const text = dialog().textContent ?? '';
        expect(text).toContain('Publish Co-op Night To Nexus Mods?');
        expect(text).toContain('under your account Dekita');
        expect(text).toContain('as a draft');
        expect(text).toContain('until you publish it on the site');
        expect(text).toContain('3 mods go in.');
        expect(text).toContain('1 mod stays out because it is switched off.');
        expect(text).toContain('1 local mod stays out');
        expect(text).toContain('becomes public domain');
        expect(text).toContain('This creates a draft.');
        expect(text).not.toContain('Marked as adult');
        expect(calls('mods.publishCollection')).toHaveLength(0);

        await click(buttonIn(dialog(), /^Cancel$/));
        expect(document.body.querySelector('[role="dialog"]')).toBeNull();
        expect(calls('mods.publishCollection')).toHaveLength(0);
    });

    it('starts the publish only once the user confirms', async () => {
        show();
        await flush();
        await click(buttonIn(row('Co-op Night'), /^Publish$/));
        await click(buttonIn(dialog(), /^Create Draft$/));
        expect(calls('mods.publishCollection')).toEqual([{ gameId: game.id, name: 'Co-op Night' }]);
        expect(toasts().join(' ')).toContain('Publishing Co-op Night to Nexus Mods');
    });

    it('says when the collection will be marked adult, and what else stays out', async () => {
        preview = previewOf({ adult: true, unknownCount: 2, offCount: 0, localCount: 0 });
        show();
        await flush();
        await click(buttonIn(row('Co-op Night'), /^Publish$/));
        const text = dialog().textContent ?? '';
        expect(text).toContain('Marked as adult, because a mod in it is.');
        expect(text).toContain('stays that way');
        expect(text).toContain('2 mods stay out because their file is not known.');
        expect(text).not.toContain('switched off');
        expect(text).not.toContain('local mod');
    });

    it('shows the reason and no dialog when the collection cannot be published', async () => {
        preview = new Error('Give the collection a description before publishing it: save it again with one.');
        show();
        await flush();
        await click(buttonIn(row('Co-op Night'), /^Publish$/));
        expect(document.body.querySelector('[role="dialog"]')).toBeNull();
        expect(toasts().join(' ')).toContain('Give the collection a description');
        expect(calls('mods.publishCollection')).toHaveLength(0);
    });

    it('shows a published collection’s revision and offers a new revision and its page', async () => {
        preview = previewOf({ name: 'Vanilla Plus', published: { revision: 3, url: URL } });
        show();
        await flush();
        const published = row('Vanilla Plus');
        expect(published.textContent).toContain('revision 3 on Nexus Mods');
        expect(() => buttonIn(published, /^Publish$/)).toThrow();
        await click(buttonIn(published, /^Open On Nexus Mods$/));
        expect(calls('app.openExternal')).toEqual([{ url: URL }]);
        // A row that was never published has no page to open.
        expect(() => buttonIn(row('Co-op Night'), /^Open On Nexus Mods$/)).toThrow();

        await click(buttonIn(published, /^Publish New Revision$/));
        const text = dialog().textContent ?? '';
        expect(text).toContain('Publish A New Revision Of Vanilla Plus?');
        expect(text).toContain('This adds a draft revision after revision 3.');
        expect(text).not.toContain('This creates a draft.');
    });

    it('keeps the row busy while its publish runs, also when the job was started before', async () => {
        jobs = [job({})];
        show();
        await flush();
        expect(buttonIn(row('Co-op Night'), /^Publish$/).disabled).toBe(true);
        expect(buttonIn(row('Vanilla Plus'), /^Publish New Revision$/).disabled).toBe(false);
    });

    it('offers the collection’s page once the publish is done', async () => {
        jobs = [job({})];
        show();
        await flush();
        collections = [saved('Co-op Night', { published: { revision: 1, url: URL } }), live, localOnly];
        await setJobs([job({ state: 'done', progress: 1, finishedAt: '2025-03-02T00:01:00Z', cancellable: false })]);

        expect(toasts().join(' ')).toContain('Revision 1 of Co-op Night is on Nexus Mods as a draft');
        expect(toasts().join(' ')).toContain('Finish it and publish it on the site.');
        expect(row('Co-op Night').textContent).toContain('revision 1 on Nexus Mods');
        const done = [...document.body.querySelectorAll('[data-toast]')].find((el) => el.textContent?.includes('Revision 1 of Co-op Night')) as HTMLElement;
        await click(buttonIn(done, /^Open On Nexus Mods$/));
        expect(calls('app.openExternal')).toEqual([{ url: URL }]);
    });

    it('says nothing about a page when the publish failed or was stopped', async () => {
        const subject = { kind: 'collection' as const, gameId: game.id, name: 'Vanilla Plus' };
        jobs = [job({ subject })];
        show();
        await flush();
        expect(buttonIn(row('Vanilla Plus'), /^Publish New Revision$/).disabled).toBe(true);
        await setJobs([job({ subject, state: 'failed', finishedAt: '2025-03-02T00:01:00Z', error: { code: 'NEXUS_ERROR', message: 'no' } })]);
        expect(toasts().join(' ')).not.toContain('of Vanilla Plus is on Nexus Mods');
        expect(buttonIn(row('Vanilla Plus'), /^Publish New Revision$/).disabled).toBe(false);
    });
});
