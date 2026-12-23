/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/modloader/source-safety.test.ts
*
* Tests for what a config's sources can not make the app do: stall on its file pattern, or download
* another file of a Nexus page than the one it names.
*
*/
import { describe, expect, it } from 'vitest';
import type { ModloaderSource, ModloaderSpec, NexusFile } from '@shared/types';
import { nxmFits, nxmPiece, resolveSource } from './source';
import type { SourceDeps } from './source';
import { nexusState, release } from './testing/fixtures';

const spec = (...sources: ModloaderSource[]): ModloaderSpec => ({ kind: 'dna', required: false, sources, patches: {}, settings: {} });
const LATEST = 'https://api.github.com/repos/owner/dna/releases/latest';

const file = (fileId: number): NexusFile => ({
    fileId,
    name: `File ${fileId}`,
    fileName: `file-${fileId}.zip`,
    version: `1.${fileId}`,
    category: 'main',
    isPrimary: false,
    sizeBytes: 1,
    uploadedAt: `2026-01-0${fileId}T00:00:00Z`,
    description: '',
    changelogHtml: null,
});

const deps = (text: Record<string, string>, premium = false): SourceDeps => ({
    downloads: {
        async text(url) {
            const body = text[url];
            if (body === undefined) throw new Error(`no ${url}`);
            return body;
        },
    },
    nexus: { state: () => nexusState(premium), getFiles: async () => [file(1), file(2), file(3)] },
});

describe('a GitHub source whose file pattern is the config’s', () => {
    it('never stalls on a pattern written to, whatever the release files are called', async () => {
        const names = Array.from({ length: 400 }, (_, i) => `${','.repeat(250)}${i}.zip`);
        const value = deps({ [LATEST]: release('v1', ...names) });
        const started = performance.now();
        for (const asset of ['^(.*?,?){18}#', '^(,+)+$', '(,|,,)+x$']) {
            await expect(resolveSource(spec({ type: 'github', repo: 'owner/dna', asset }), value)).rejects.toMatchObject({ code: 'NOT_FOUND' });
        }
        expect(performance.now() - started).toBeLessThan(3000);
    });

    it('says so when the pattern is one the app does not run, instead of running it', async () => {
        const value = deps({ [LATEST]: release('v1', 'DNA-1.zip') });
        await expect(resolveSource(spec({ type: 'github', repo: 'owner/dna', asset: '^(DNA)-\\1' }), value)).rejects.toMatchObject({
            code: 'INVALID_ARGS',
            message: expect.stringContaining('back-reference'),
        });
    });

    it('passes over a file with a name longer than any file name', async () => {
        const value = deps({ [LATEST]: release('v1', `${'a'.repeat(300)}.zip`, 'DNA-1.zip') });
        expect(await resolveSource(spec({ type: 'github', repo: 'owner/dna', asset: '\\.zip$' }), value)).toMatchObject({ fileName: 'github-v1-DNA-1.zip' });
    });
});

describe('an nxm link and the file a source pins', () => {
    const page = { gameSlug: 'site', modId: 42 };
    const pinned = (fileId?: number): ModloaderSource => ({ type: 'nexus', game: 'site', modId: 42, ...(fileId ? { fileId } : {}) });
    const grant = (fileId: number) => ({ ...page, fileId, key: 'k', expires: 9_999_999_999 });

    it('fits a source of the same page that pins that file, or pins none', () => {
        expect(nxmFits(pinned(2), { ...page, fileId: 2 })).toBe(true);
        expect(nxmFits(pinned(), { ...page, fileId: 2 })).toBe(true);
        expect(nxmFits(pinned(3), { ...page, fileId: 2 })).toBe(false);
        expect(nxmFits(pinned(2), { gameSlug: 'site', modId: 7, fileId: 2 })).toBe(false);
        expect(nxmFits({ type: 'github', repo: 'a/b' }, { ...page, fileId: 2 })).toBe(false);
    });

    it('is for the one download whose file it is: the part that pins it before the loader that takes any', () => {
        const parts = (fileId?: number) => [{ id: 'profile', name: 'Profile', sources: [pinned(fileId)] }];
        expect(nxmPiece({ sources: [pinned(1)], parts: parts(2) }, { ...page, fileId: 2 })).toBe('profile');
        expect(nxmPiece({ sources: [pinned(1)], parts: parts(2) }, { ...page, fileId: 1 })).toBe('core');
        expect(nxmPiece({ sources: [pinned(1)], parts: parts(2) }, { ...page, fileId: 3 })).toBeNull();
        expect(nxmPiece({ sources: [pinned()], parts: parts(2) }, { ...page, fileId: 2 })).toBe('profile');
        expect(nxmPiece({ sources: [pinned()], parts: parts(2) }, { ...page, fileId: 9 })).toBe('core');
        expect(nxmPiece({ sources: [pinned()], parts: parts() }, { ...page, fileId: 9 })).toBe('core');
        expect(nxmPiece({ sources: [{ type: 'github', repo: 'a/b' }], parts: parts() }, { ...page, fileId: 9 })).toBe('profile');
        expect(nxmPiece({ sources: [pinned(1)] }, { gameSlug: 'site', modId: 7, fileId: 1 })).toBeNull();
    });

    it('never replaces the file a source pins with the file of the link', async () => {
        const value = deps({});
        // The link's own file: used, with its key.
        expect(await resolveSource(spec(pinned(2)), value, { nxm: grant(2) })).toMatchObject({ nexus: { fileId: 2, nxm: { key: 'k' } } });
        // Another file of the page: the link is no use for this source, which needs Premium without one.
        await expect(resolveSource(spec(pinned(2)), value, { nxm: grant(3) })).rejects.toMatchObject({ code: 'NEXUS_PREMIUM_REQUIRED' });
        // With Premium the pinned file is downloaded, and the link's key is not attached to it.
        const resolved = await resolveSource(spec(pinned(2)), deps({}, true), { nxm: grant(3) });
        expect(resolved.nexus).toEqual({ game: 'site', modId: 42, fileId: 2 });
        // A source that pins nothing takes the file the link is for.
        expect(await resolveSource(spec(pinned()), value, { nxm: grant(1) })).toMatchObject({ nexus: { fileId: 1, nxm: { key: 'k' } } });
    });
});
