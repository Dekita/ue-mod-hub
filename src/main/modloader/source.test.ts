/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/modloader/source.test.ts
* 
* Tests for choosing the first usable loader release from GitHub and Nexus sources.
* 
*/
import { describe, expect, it } from 'vitest';
import { AppError } from '@shared/errors';
import type { ModloaderSource, ModloaderSpec, NexusFile, NexusState } from '@shared/types';
import { latestRelease, resolveSource, sourceHints } from './source';
import type { SourceDeps } from './source';
import { nexusState, release } from './testing/fixtures';

const spec = (...sources: ModloaderSource[]): ModloaderSpec => ({ kind: 'dna', required: false, sources, patches: {}, settings: {} });
const NEXUS: ModloaderSource = { type: 'nexus', game: 'site', modId: 42 };
const GITHUB: ModloaderSource = { type: 'github', repo: 'owner/dna' };

const file = (fileId: number, category: NexusFile['category'], uploadedAt: string, version = `1.${fileId}`): NexusFile => ({
    fileId,
    name: `DNA ${version}`,
    fileName: `DNA-${version}-StellarBlade-42-${fileId}.zip`,
    version,
    category,
    isPrimary: false,
    sizeBytes: 1,
    uploadedAt,
    description: '',
    changelogHtml: null,
});

function deps(options: { text?: Record<string, string | AppError>; files?: NexusFile[]; state?: NexusState } = {}) {
    const calls: string[] = [];
    const value: SourceDeps = {
        downloads: {
            async text(url, opts) {
                calls.push(url);
                expect(opts?.headers?.['accept']).toBe('application/vnd.github+json');
                expect(opts?.headers?.['user-agent']).toBeTruthy();
                const body = options.text?.[url];
                if (body === undefined) throw new AppError('NETWORK', `Request failed (HTTP 404): ${url}`);
                if (body instanceof AppError) throw body;
                return body;
            },
        },
        nexus: {
            state: () => options.state ?? nexusState(true),
            async getFiles(game, modId) {
                calls.push(`nexus:${game}/${modId}`);
                return options.files ?? [];
            },
        },
    };
    return { value, calls };
}

const LATEST = 'https://api.github.com/repos/owner/dna/releases/latest';
const FILES = [file(1, 'old', '2026-01-01T00:00:00Z'), file(3, 'main', '2026-03-01T00:00:00Z'), file(2, 'main', '2026-02-01T00:00:00Z'), file(4, 'archived', '2026-04-01T00:00:00Z')];

describe('resolveSource', () => {
    it('github: latest release, first .zip by default, version = tag', async () => {
        const { value } = deps({ text: { [LATEST]: release('v0.9.0', 'DNA-0.9.0-StellarBlade-symbols.txt', 'DNA-0.9.0-StellarBlade.zip', 'other.zip') } });
        expect(await resolveSource(spec(GITHUB), value)).toEqual({
            from: 'github',
            url: 'https://github.com/o/r/releases/download/v0.9.0/DNA-0.9.0-StellarBlade.zip',
            version: 'v0.9.0',
            fileName: 'github-v0.9.0-DNA-0.9.0-StellarBlade.zip',
        });
    });

    it('github: a tag and an asset regex (case-insensitive) pick the file', async () => {
        const url = 'https://api.github.com/repos/owner/dna/releases/tags/v1.0';
        const { value } = deps({ text: { [url]: release('v1.0', 'DNA-1.0-StellarBlade.zip', 'DNA-1.0-FF7Rebirth.zip') } });
        const resolved = await resolveSource(spec({ ...GITHUB, tag: 'v1.0', asset: '^dna-.+-ff7rebirth\\.zip$' }), value);
        expect(resolved).toMatchObject({ version: 'v1.0', url: expect.stringMatching(/FF7Rebirth\.zip$/) });
        await expect(resolveSource(spec({ ...GITHUB, tag: 'v1.0', asset: 'Hogwarts' }), value)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('github: a rate limit is a clear NETWORK error and the next source is tried', async () => {
        const limited = new AppError('NETWORK', `Request failed (HTTP 403): ${LATEST}`);
        const { value } = deps({ text: { [LATEST]: limited } });
        await expect(resolveSource(spec(GITHUB), value)).rejects.toMatchObject({ code: 'NETWORK', message: expect.stringContaining("GitHub's download limit") });
        const log: string[] = [];
        const fallback = await resolveSource(spec(GITHUB, { type: 'url', url: 'https://cdn.example.com/dna/DNA-1.0.zip' }), value, { log: (t) => log.push(t) });
        expect(fallback).toMatchObject({ from: 'url', url: 'https://cdn.example.com/dna/DNA-1.0.zip', version: 'DNA-1.0', fileName: expect.stringMatching(/^url-[0-9a-f]{10}-DNA-1\.0\.zip$/) });
        expect(log.join('\n')).toContain('trying the next download source');
    });

    it('url: https only; a configured version label wins', async () => {
        const { value } = deps();
        await expect(resolveSource(spec({ type: 'url', url: 'http://example.com/x.zip' }), value)).rejects.toMatchObject({ code: 'FORBIDDEN' });
        expect(await resolveSource(spec({ type: 'url', url: 'https://example.com/a%20b.zip', version: '2.0' }), value)).toMatchObject({ version: '2.0', fileName: expect.stringMatching(/^url-[0-9a-f]{10}-a_b\.zip$/) });
    });

    it('url: the cache name differs for different URLs with the same file name', async () => {
        const { value } = deps();
        const a = await resolveSource(spec({ type: 'url', url: 'https://example.com/v1/latest/download/UE4SS.zip' }), value);
        const b = await resolveSource(spec({ type: 'url', url: 'https://example.com/v2/latest/download/UE4SS.zip' }), value);
        const again = await resolveSource(spec({ type: 'url', url: 'https://example.com/v1/latest/download/UE4SS.zip' }), value);
        expect(a.fileName).not.toBe(b.fileName);
        expect(again.fileName).toBe(a.fileName);
    });

    it('nexus with Premium: the newest non-archived main file, or the configured file', async () => {
        const { value, calls } = deps({ files: FILES });
        expect(await resolveSource(spec(NEXUS, GITHUB), value)).toEqual({
            from: 'nexus',
            nexus: { game: 'site', modId: 42, fileId: 3 },
            version: '1.3',
            fileName: 'nexus-3-DNA-1.3-StellarBlade-42-3.zip',
        });
        expect(calls).toEqual(['nexus:site/42']);
        expect(await resolveSource(spec({ ...NEXUS, fileId: 2 }), value)).toMatchObject({ nexus: { fileId: 2 }, version: '1.2' });
        await expect(resolveSource(spec({ ...NEXUS, fileId: 99 }), value)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('nexus without Premium is skipped for the next source', async () => {
        const { value, calls } = deps({ files: FILES, state: nexusState(false), text: { [LATEST]: release('v1', 'a.zip') } });
        expect(await resolveSource(spec(NEXUS, GITHUB), value)).toMatchObject({ from: 'github' });
        expect(calls).toEqual([LATEST]);
    });

    it('fails with NEXUS_PREMIUM_REQUIRED when only Nexus could work, without a key or Premium', async () => {
        for (const state of [nexusState(false), nexusState(false, false)]) {
            const { value } = deps({ files: FILES, state });
            const error = (await resolveSource(spec(NEXUS), value).catch((e: unknown) => e)) as AppError;
            expect(error).toMatchObject({ code: 'NEXUS_PREMIUM_REQUIRED', message: expect.stringContaining('Mod manager download') });
            expect(error.message).toContain('https://www.nexusmods.com/site/mods/42');
        }
        // GitHub failing as well still points at Nexus: that is the source the user can fix.
        const { value } = deps({ state: nexusState(false) });
        await expect(resolveSource(spec(GITHUB, NEXUS), value)).rejects.toMatchObject({ code: 'NEXUS_PREMIUM_REQUIRED' });
    });

    it('an nxm link for exactly this page makes Nexus usable without Premium and picks its file', async () => {
        const grant = { gameSlug: 'site', modId: 42, fileId: 2, key: 'k', expires: 9_999_999_999 };
        const { value } = deps({ files: FILES, state: nexusState(false) });
        expect(await resolveSource(spec(NEXUS, GITHUB), value, { nxm: grant })).toMatchObject({
            from: 'nexus',
            nexus: { game: 'site', modId: 42, fileId: 2, nxm: { key: 'k', expires: 9_999_999_999 } },
        });
        // A link for another page does not help.
        const other = { ...grant, modId: 7 };
        await expect(resolveSource(spec(NEXUS), value, { nxm: other })).rejects.toMatchObject({ code: 'NEXUS_PREMIUM_REQUIRED' });
        // Without an API key nothing can be downloaded from Nexus at all.
        const { value: noKey } = deps({ files: FILES, state: nexusState(false, false) });
        await expect(resolveSource(spec(NEXUS), noKey, { nxm: grant })).rejects.toMatchObject({ code: 'NEXUS_PREMIUM_REQUIRED' });
    });

    it('stops at cancel and refuses an empty spec', async () => {
        const controller = new AbortController();
        controller.abort();
        await expect(resolveSource(spec(GITHUB), deps().value, { signal: controller.signal })).rejects.toMatchObject({ code: 'CANCELLED' });
        await expect(resolveSource(spec(), deps().value)).rejects.toMatchObject({ code: 'UNSUPPORTED' });
    });
});

describe('sourceHints', () => {
    it('asks for a Nexus link only when no source before a usable one works for the account', () => {
        expect(sourceHints(spec(NEXUS, GITHUB), nexusState(false))).toEqual({ needsNexusLink: false, nexusUrl: 'https://www.nexusmods.com/site/mods/42?tab=files' });
        expect(sourceHints(spec(NEXUS), nexusState(false))).toEqual({ needsNexusLink: true, nexusUrl: 'https://www.nexusmods.com/site/mods/42?tab=files' });
        expect(sourceHints(spec(NEXUS), nexusState(true))).toEqual({ needsNexusLink: false, nexusUrl: 'https://www.nexusmods.com/site/mods/42?tab=files' });
        expect(sourceHints(spec(NEXUS), nexusState(true, false))).toMatchObject({ needsNexusLink: true });
        expect(sourceHints(spec(GITHUB), nexusState(false))).toEqual({ needsNexusLink: false, nexusUrl: null });
    });
});

describe('latestRelease', () => {
    const github = { [LATEST]: release('v2.0.0', 'DNA-2.0.0.zip') };

    it('follows the source a reinstall would use, without downloading', async () => {
        // Premium: the Nexus page's newest main file.
        expect(await latestRelease('dna', [NEXUS, GITHUB], deps({ files: FILES, text: github }).value)).toEqual({
            version: '1.3',
            pinned: false,
            needsNexusLink: false,
            nexusUrl: 'https://www.nexusmods.com/site/mods/42',
        });
        // Free account: GitHub when the config lists it after Nexus, else Nexus through "Mod manager download".
        expect(await latestRelease('dna', [NEXUS, GITHUB], deps({ files: FILES, text: github, state: nexusState(false) }).value)).toMatchObject({ version: 'v2.0.0', needsNexusLink: false });
        expect(await latestRelease('dna', [NEXUS], deps({ files: FILES, state: nexusState(false) }).value)).toMatchObject({ version: '1.3', needsNexusLink: true });
        // A fixed file, tag or link is pinned.
        expect(await latestRelease('dna', [{ ...NEXUS, fileId: 2 }], deps({ files: FILES }).value)).toMatchObject({ version: '1.2', pinned: true });
        expect(await latestRelease('dna', [{ type: 'url', url: 'https://x.test/DNA.zip', version: '1.0' }], deps().value)).toEqual({ version: '1.0', pinned: true, needsNexusLink: false, nexusUrl: null });
    });

    it('needs a linked account for a Nexus-only loader', async () => {
        await expect(latestRelease('dna', [NEXUS], deps({ state: nexusState(false, false) }).value)).rejects.toMatchObject({ code: 'NEXUS_NO_KEY' });
        expect(await latestRelease('dna', [NEXUS, GITHUB], deps({ text: github, state: nexusState(false, false) }).value)).toMatchObject({ version: 'v2.0.0' });
    });
});
