import { describe, expect, it } from 'vitest';
import type { ManagedGame, ServerEntry } from '@shared/types';
import { DEFAULT_SERVER_FILTER, activeFilterCount, filterServers, isFull, normaliseText } from './server-filter';
import { joinArgs, joinBlock, joinErrorKind } from './server-join';

function server(overrides: Partial<ServerEntry>): ServerEntry {
    return {
        id: 'srv',
        gameKey: 'palworld',
        name: 'Server',
        description: '',
        longDescription: null,
        splashUrl: null,
        logoUrl: null,
        gameVersion: 'v0.6.1',
        platform: 'steam',
        players: 0,
        maxPlayers: 32,
        hasPassword: false,
        discordInvite: null,
        requiredModCount: 0,
        optionalModCount: 0,
        hasSavedPassword: false,
        ...overrides,
    };
}

const LIST = [
    server({ id: 'a', name: 'Alpha PvE', description: 'Friendly boosted rates', players: 10, requiredModCount: 2 }),
    server({ id: 'b', name: 'bravo hardcore', description: 'Permadeath', players: 32, maxPlayers: 32, hasPassword: true }),
    server({ id: 'c', name: 'Charlie', description: 'Unknown players', players: null, maxPlayers: null, optionalModCount: 5 }),
    server({ id: 'd', name: `Del‮ta PvE`, description: 'Bidi name', players: 10 }),
];

const ids = (list: ServerEntry[]) => list.map((s) => s.id);

describe('filterServers', () => {
    it('sorts by players by default (unknown last, ties by name)', () => {
        expect(ids(filterServers(LIST, DEFAULT_SERVER_FILTER))).toEqual(['b', 'a', 'd', 'c']);
    });

    it('sorts by name and by total mods', () => {
        expect(ids(filterServers(LIST, { ...DEFAULT_SERVER_FILTER, sort: 'name' }))).toEqual(['a', 'b', 'c', 'd']);
        expect(ids(filterServers(LIST, { ...DEFAULT_SERVER_FILTER, sort: 'mods' }))).toEqual(['c', 'a', 'b', 'd']);
    });

    it('searches name and description, all words, case- and bidi-insensitively', () => {
        expect(ids(filterServers(LIST, { ...DEFAULT_SERVER_FILTER, query: 'pve' }))).toEqual(['a', 'd']);
        expect(ids(filterServers(LIST, { ...DEFAULT_SERVER_FILTER, query: 'delta' }))).toEqual(['d']);
        expect(ids(filterServers(LIST, { ...DEFAULT_SERVER_FILTER, query: 'PERMADEATH' }))).toEqual(['b']);
        expect(ids(filterServers(LIST, { ...DEFAULT_SERVER_FILTER, query: 'alpha rates' }))).toEqual(['a']);
        expect(ids(filterServers(LIST, { ...DEFAULT_SERVER_FILTER, query: 'alpha permadeath' }))).toEqual([]);
        expect(ids(filterServers(LIST, { ...DEFAULT_SERVER_FILTER, query: '   ' }))).toHaveLength(4);
    });

    it('applies the hide filters', () => {
        expect(ids(filterServers(LIST, { ...DEFAULT_SERVER_FILTER, hideFull: true }))).not.toContain('b');
        expect(ids(filterServers(LIST, { ...DEFAULT_SERVER_FILTER, hideLocked: true }))).not.toContain('b');
        expect(ids(filterServers(LIST, { ...DEFAULT_SERVER_FILTER, hideModded: true }))).toEqual(['b', 'd', 'c']);
        expect(activeFilterCount({ ...DEFAULT_SERVER_FILTER, hideFull: true, hideModded: true })).toBe(2);
    });

    it('does not mutate the input', () => {
        const copy = [...LIST];
        filterServers(LIST, { ...DEFAULT_SERVER_FILTER, sort: 'name' });
        expect(LIST).toEqual(copy);
    });
});

describe('server helpers', () => {
    it('knows when a server is full', () => {
        expect(isFull({ players: 32, maxPlayers: 32 })).toBe(true);
        expect(isFull({ players: 31, maxPlayers: 32 })).toBe(false);
        expect(isFull({ players: null, maxPlayers: 32 })).toBe(false);
        expect(isFull({ players: 3, maxPlayers: 0 })).toBe(false);
    });

    it('normalises text for search', () => {
        expect(normaliseText('A​B‮C')).toBe('abc');
    });
});

describe('join flow', () => {
    const client: Pick<ManagedGame, 'gameKey' | 'variant' | 'valid'> = { gameKey: 'palworld', variant: 'game', valid: true };

    it('blocks the dedicated server, the demo, other games and invalid installs', () => {
        const open = server({});
        expect(joinBlock({ ...client, variant: 'server' }, open, '')).toBe('notFullGame');
        expect(joinBlock({ ...client, variant: 'demo' }, open, '')).toBe('notFullGame');
        expect(joinBlock({ ...client, gameKey: 'tekken8' }, open, '')).toBe('notFullGame');
        expect(joinBlock({ ...client, valid: false }, open, '')).toBe('invalidGame');
        expect(joinBlock(client, open, '')).toBeNull();
    });

    it('needs a password unless one is typed or saved', () => {
        expect(joinBlock(client, server({ hasPassword: true }), '')).toBe('needsPassword');
        expect(joinBlock(client, server({ hasPassword: true }), 'pw')).toBeNull();
        expect(joinBlock(client, server({ hasPassword: true, hasSavedPassword: true }), '')).toBeNull();
    });

    it('only sends remember together with a typed password', () => {
        expect(joinArgs('g', 's', '', false)).toEqual({ gameId: 'g', serverId: 's' });
        expect(joinArgs('g', 's', 'pw', true)).toEqual({ gameId: 'g', serverId: 's', password: 'pw', remember: true });
        expect(joinArgs('g', 's', 'pw', false)).toEqual({ gameId: 'g', serverId: 's', password: 'pw', remember: false });
    });

    it('classifies join errors', () => {
        const err = (code: string) => Object.assign(new Error('x'), { code });
        expect(joinErrorKind(err('INVALID_ARGS'))).toBe('password');
        expect(joinErrorKind(err('UNSUPPORTED'))).toBe('notFullGame');
        expect(joinErrorKind(err('GAME_INVALID'))).toBe('invalidGame');
        expect(joinErrorKind(err('NOT_FOUND'))).toBe('gone');
        expect(joinErrorKind(err('BUSY'))).toBe('busy');
        expect(joinErrorKind(err('IO'))).toBe('other');
        expect(joinErrorKind(new Error('plain'))).toBe('other');
    });
});
