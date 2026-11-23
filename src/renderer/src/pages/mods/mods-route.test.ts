import { describe, expect, it } from 'vitest';
import { resolveModsRoute } from './mods-route';

const loaded = (count: number) => ({ status: 'success', count }) as const;

describe('resolveModsRoute', () => {
    it('lands /mods on Installed when mods are installed', () => {
        expect(resolveModsRoute('', loaded(3), true)).toEqual({ kind: 'tab', tab: 'installed' });
    });

    it('lands /mods on Browse (Trending) when nothing is installed', () => {
        expect(resolveModsRoute('', loaded(0), true)).toEqual({ kind: 'tab', tab: 'browse' });
    });

    it('stays on Installed for games without Nexus, even while loading', () => {
        expect(resolveModsRoute('', loaded(0), false)).toEqual({ kind: 'tab', tab: 'installed' });
        expect(resolveModsRoute('', { status: 'pending' }, false)).toEqual({ kind: 'tab', tab: 'installed' });
    });

    it('waits (no redirect) while the installed list is loading', () => {
        expect(resolveModsRoute('', { status: 'pending' }, true)).toEqual({ kind: 'pending' });
    });

    it('falls back to Installed when the installed list fails', () => {
        expect(resolveModsRoute('', { status: 'error' }, true)).toEqual({ kind: 'tab', tab: 'installed' });
    });

    it('keeps explicit tabs regardless of what is installed', () => {
        for (const tab of ['installed', 'browse', 'lists', 'cache'] as const) {
            expect(resolveModsRoute(tab, { status: 'pending' }, true)).toEqual({ kind: 'tab', tab });
            expect(resolveModsRoute(`${tab}/`, loaded(0), true)).toEqual({ kind: 'tab', tab });
        }
    });

    it('recognises Nexus deep links and sends unknown paths to Installed', () => {
        expect(resolveModsRoute('nexus/1313', loaded(1), true)).toEqual({ kind: 'deepLink', modId: 1313 });
        expect(resolveModsRoute('nope', loaded(0), true)).toEqual({ kind: 'tab', tab: 'installed' });
    });
});
