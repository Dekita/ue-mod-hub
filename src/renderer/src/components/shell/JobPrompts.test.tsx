// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { createQueryClient } from '@/data';
import { act, cleanup, render } from '@/test/render';
import { Toaster } from '@/components/ui/Toast';
import { JobPrompts } from './JobPrompts';

const question = {
    id: 'q1',
    title: 'Cool would replace files the hub manages',
    body: '2 of its files are already installed by UE4SS.',
    details: ['Pal/Binaries/Win64/dwmapi.dll  (UE4SS)'],
    choices: [
        { id: 'overwrite', label: 'Install Over Them' },
        { id: 'skip', label: 'Skip Them', detail: 'Keep theirs.' },
        { id: 'cancel', label: 'Cancel Install' },
    ],
    defaultChoice: 'skip',
};
const job = { id: 'job-1', kind: 'install', title: 'Install Cool', gameId: 'g', state: 'running', progress: null, detail: 'Waiting for your choice', cancellable: true, error: null, log: [], notices: [], question, createdAt: '', finishedAt: null };

afterEach(cleanup);

describe('JobPrompts', () => {
    it('shows a waiting job\'s question with the default first, and sends the choice', async () => {
        const invoke = vi.fn(async (command: string, _args?: unknown) => (command === 'jobs.list' ? [job] : null));
        (window as unknown as { api: unknown }).api = { invoke: async (command: string, args: unknown) => ({ ok: true, value: await invoke(command, args) }), on: () => () => undefined, pathForFile: () => '' };
        render(
            <QueryClientProvider client={createQueryClient()}>
                <JobPrompts />
            </QueryClientProvider>,
        );
        for (let i = 0; i < 6; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
        expect(document.body.textContent).toContain('Cool would replace files the hub manages');
        expect(document.body.textContent).toContain('dwmapi.dll');
        const labels = [...document.body.querySelectorAll('button .umh-blk-title')].map((el) => el.textContent);
        expect(labels[0]).toBe('Skip Them (default)');
        const overwrite = [...document.body.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Install Over Them'));
        await act(async () => overwrite?.click());
        expect(invoke).toHaveBeenCalledWith('jobs.answer', { jobId: 'job-1', questionId: 'q1', choice: 'overwrite' });
    });

    const flush = async () => {
        for (let i = 0; i < 6; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    };
    const choice = (label: string) => [...document.body.querySelectorAll('button')].find((b) => b.textContent?.startsWith(label));
    const mount = (invoke: (command: string, args?: unknown) => Promise<unknown>) => {
        const bridge = async (command: string, args: unknown) => {
            try {
                return { ok: true, value: await invoke(command, args) };
            } catch (error) {
                return { ok: false, error: { code: 'INTERNAL', message: (error as Error).message } };
            }
        };
        (window as unknown as { api: unknown }).api = { invoke: bridge, on: () => () => undefined, pathForFile: () => '' };
        const client = createQueryClient();
        render(
            <QueryClientProvider client={client}>
                <JobPrompts />
                <Toaster />
            </QueryClientProvider>,
        );
        return client;
    };

    it('sends one answer at a time', async () => {
        let release: () => void = () => undefined;
        const invoke = vi.fn(async (command: string, _args?: unknown) => {
            if (command === 'jobs.list') return [job];
            if (command === 'jobs.answer') await new Promise<void>((resolve) => (release = resolve));
            return null;
        });
        mount(invoke);
        await flush();
        await act(async () => choice('Install Over Them')?.click());
        // While it is on its way, every choice is busy.
        expect(choice('Install Over Them')?.getAttribute('aria-busy')).toBe('true');
        expect(choice('Skip Them')?.disabled).toBe(true);
        await act(async () => choice('Skip Them')?.click());
        await act(async () => choice('Install Over Them')?.click());
        expect(invoke.mock.calls.filter(([command]) => command === 'jobs.answer')).toHaveLength(1);
        await act(async () => release());
    });

    it('lets the user pick again or stop the job when the answer does not get through', async () => {
        let fail = true;
        const invoke = vi.fn(async (command: string, _args?: unknown) => {
            if (command === 'jobs.list') return [job];
            if (command === 'jobs.answer' && fail) throw new Error('The window lost its connection');
            return null;
        });
        mount(invoke);
        await flush();
        expect(choice('Stop This Task')).toBeUndefined();
        await act(async () => choice('Skip Them')?.click());
        await flush();
        expect(document.body.querySelector('[role="alert"]')?.textContent).toContain('The window lost its connection');
        // Every choice works again, and the job can be stopped from here.
        expect(choice('Skip Them')?.disabled).toBe(false);
        await act(async () => choice('Stop This Task')?.click());
        expect(invoke).toHaveBeenCalledWith('jobs.cancel', { jobId: 'job-1' });

        fail = false;
        await flush();
        await act(async () => choice('Skip Them')?.click());
        await flush();
        expect(invoke.mock.calls.filter(([command]) => command === 'jobs.answer')).toHaveLength(2);
        expect(document.body.querySelector('[role="alert"]')).toBeNull();
    });

    it('does not show the notices of jobs that had finished before the list first loaded', async () => {
        const finished = { ...job, id: 'old', question: null, state: 'done', notices: ['Skipped 2 files'], finishedAt: '2025-01-01T00:00:00Z' };
        const client = mount(async (command) => (command === 'jobs.list' ? [finished] : null));
        await flush();
        expect(document.body.querySelector('[data-toast]')).toBeNull();
        // One that finishes while the app is open is shown.
        await act(async () => void client.setQueryData(['cmd', 'jobs.list'], [finished, { ...finished, id: 'new', title: 'Install New' }]));
        await flush();
        expect([...document.body.querySelectorAll('[data-toast]')].map((el) => el.textContent)).toEqual([expect.stringContaining('Install New')]);
    });

    it('shows the notices of a job that finished while the page was starting, before the list first loaded', async () => {
        const early = { ...job, id: 'early', title: 'Mod list of Palworld', question: null, state: 'done', notices: ['The mod list of this game is damaged.'], finishedAt: new Date().toISOString() };
        mount(async (command) => (command === 'jobs.list' ? [early] : null));
        await flush();
        expect([...document.body.querySelectorAll('[data-toast]')].map((el) => el.textContent)).toContainEqual(expect.stringContaining('The mod list of this game is damaged.'));
    });
});
