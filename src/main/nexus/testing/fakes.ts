/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/nexus/testing/fakes.ts
* 
* Provides test helpers: an in-memory fake Core slice and a scripted fake fetch for Nexus tests.
* 
* Test helpers: an in-memory fake Core slice and a scripted fetch. Only imported by tests.
* 
*/
import type { AppEvents, EventName } from '@shared/contract';
import type { GameDefinition, ManagedGame, Settings } from '@shared/types';
import type { EventBus, SecretsService } from '../../core';
import { nullLogger } from '../../base/logger';
import type { NexusDeps } from '../service';
import { summaryOfManaged } from '../../games/summary';

export interface FakeRequest {
    url: string;
    method: string;
    headers: Record<string, string>;
    body: string | null;
}

export type Route = (request: FakeRequest) => Response | Promise<Response>;

export function json(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
    return new Response(JSON.stringify(body), {
        status: init.status ?? 200,
        headers: { 'content-type': 'application/json', ...init.headers },
    });
}

/** Fetch that answers by URL path (without query) and records every request. */
export function fakeFetch(routes: Record<string, Route>) {
    const requests: FakeRequest[] = [];
    const impl = async (input: string, init?: RequestInit): Promise<Response> => {
        const headers = Object.fromEntries(new Headers(init?.headers).entries());
        const request: FakeRequest = { url: input, method: init?.method ?? 'GET', headers, body: typeof init?.body === 'string' ? init.body : null };
        requests.push(request);
        const url = new URL(input);
        const route = routes[url.pathname];
        if (!route) return json({ message: 'no route' }, { status: 404 });
        return route(request);
    };
    return { impl, requests, count: (path: string) => requests.filter((r) => new URL(r.url).pathname === path).length };
}

export function fakeCore(stateDir: string, options: { key?: string | null; games?: ManagedGame[]; findThrows?: boolean; catalog?: GameDefinition[]; activeGameId?: string | null } = {}) {
    let nexusKey: string | null = options.key ?? null;
    const emitted: { event: EventName; payload: unknown }[] = [];
    const secrets: SecretsService = {
        getNexusKey: () => nexusKey,
        setNexusKey: (key) => {
            nexusKey = key;
        },
    };
    const events: EventBus = {
        emit<E extends EventName>(event: E, payload: AppEvents[E]) {
            emitted.push({ event, payload });
        },
    };
    const games = options.games ?? [];
    const deps: NexusDeps = {
        secrets,
        events,
        logger: nullLogger,
        paths: { userData: stateDir, logFile: '', stateDir, tempDir: stateDir, resourcesDir: stateDir, gameConfigsDir: stateDir, defaultCacheDir: stateDir },
        games: {
            configs: { inspectArchive: async () => Promise.reject(new Error('not used')), importArchive: async () => Promise.reject(new Error('not used')) },
            list: async () => games,
            resolve: async () => {
                throw new Error('not used');
            },
            summaries: async () => games.map(summaryOfManaged),
            findByNexusSlug: async (slug) => {
                if (options.findThrows) throw new Error('games broken');
                const found = games.find((g) => g.nexusSlug === slug);
                return found ? summaryOfManaged(found) : null;
            },
            launch: async () => undefined,
            refresh: async () => undefined,
            catalog: () => options.catalog ?? [],
        },
        settings: {
            get: () => ({ activeGameId: options.activeGameId ?? null }) as Settings,
            update: () => ({}) as Settings,
            setCacheDir: () => ({}) as Settings,
            setActiveGame: () => ({}) as Settings,
            onChange: () => () => undefined,
        },
    };
    return { deps, emitted, secrets };
}
