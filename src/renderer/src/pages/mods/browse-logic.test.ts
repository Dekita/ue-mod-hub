/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/mods/browse-logic.test.ts
*
* Tests for Browse's presets, view URL params, remembered layout and de-duplication.
*
*/
import { describe, expect, it } from 'vitest';
import type { NexusMod } from '@shared/types';
import { LAYOUT_STORAGE_KEY, PRESETS, browseView, dedupeMods, readLayout, saveLayout, withViewParam } from './browse-logic';

describe('browse view', () => {
    it('uses the preset unless the URL names a valid sort and time range', () => {
        expect(browseView('trending', new URLSearchParams())).toEqual(PRESETS.trending);
        expect(browseView('trending', new URLSearchParams('sort=downloads&period=28'))).toEqual({ sort: 'downloads', period: '28' });
        expect(browseView('latestAdded', new URLSearchParams('sort=hot&period=3'))).toEqual(PRESETS.latestAdded);
    });

    it('keeps the preset’s own values out of the URL', () => {
        const base = new URLSearchParams('feed=trending&q=x');
        expect(withViewParam(base, 'trending', 'sort', 'downloads').toString()).toBe('feed=trending&q=x&sort=downloads');
        expect(withViewParam(new URLSearchParams('feed=trending&period=28'), 'trending', 'period', '7').toString()).toBe('feed=trending');
        // The input is never changed.
        expect(base.toString()).toBe('feed=trending&q=x');
    });
});

describe('layout', () => {
    it('remembers the list layout and falls back to the grid', () => {
        const store = new Map<string, string>();
        const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
        expect(readLayout(storage)).toBe('grid');
        saveLayout('list', storage);
        expect(store.get(LAYOUT_STORAGE_KEY)).toBe('list');
        expect(readLayout(storage)).toBe('list');
        store.set(LAYOUT_STORAGE_KEY, 'weird');
        expect(readLayout(storage)).toBe('grid');
        expect(readLayout({ getItem: () => { throw new Error('blocked'); } })).toBe('grid');
    });
});

describe('dedupeMods', () => {
    it('keeps each mod where it first came', () => {
        const mod = (modId: number, name: string) => ({ modId, name }) as NexusMod;
        expect(dedupeMods([mod(1, 'a'), mod(2, 'b'), mod(1, 'c')]).map((m) => m.name)).toEqual(['a', 'b']);
    });
});
