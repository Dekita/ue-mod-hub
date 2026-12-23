/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/lists/publish.test.ts
*
* Tests for publishing a saved collection to Nexus Mods: the bundle that is built (checked against
* the fields Vortex's collection schema requires), what the user is shown before confirming, the
* job that uploads and creates the draft, a second publish becoming a new revision, a collection
* that is gone from the site, and everything that stops a publish before anything is sent.
*
* Nexus Mods is faked: the upload and the draft are two functions of the fake service.
*
*/
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '@shared/errors';
import type { NexusMod } from '@shared/types';
import { extract7z, list7z } from '../../archive/sevenzip';
import { buildZip } from '../../archive/testing/zip-writer';
import { CollectionGone } from '../../nexus/publish';
import type { DraftRequest, DraftResult } from '../../nexus/publish';
import { createFullModsService } from '../service';
import type { FullModsService } from '../service';
import { GAME_ID, createFakeEnv, nexusFile, placeFile } from '../testing/fake-env';
import type { FakeEnv } from '../testing/fake-env';
import { BUNDLE_JSON, collectionPayload, vortexCollection, writeBundle } from './bundle';
import type { BundleInput, VortexCollection } from './bundle';
import { parseCollection } from './collection';
import { COLLECTIONS_FILE } from './saved';

let env: FakeEnv;
let mods: FullModsService;
/** What the fake Nexus was sent. */
let uploads: { fileName: string; entries: string[]; collection: VortexCollection }[];
let drafts: DraftRequest[];
let answerDraft: (request: DraftRequest) => DraftResult | Promise<DraftResult>;

beforeEach(async () => {
    env = await createFakeEnv();
    mods = createFullModsService(env.core);
    env.nexusState = { hasKey: true, account: { userId: 72, name: 'Dekita', isPremium: true, isSupporter: false, avatarUrl: null }, rateLimits: null };
    uploads = [];
    drafts = [];
    answerDraft = (request) =>
        request.collectionId === null ? { collectionId: '4242', slug: 'abc123', revisionNumber: 1, revisionStatus: 'draft' } : { collectionId: request.collectionId, slug: null, revisionNumber: drafts.length, revisionStatus: 'draft' };
    env.core.nexus.uploadCollectionBundle = async (archivePath, fileName, options) => {
        // The archive is gone once the job ends: it is read here, as the upload would.
        const out = mkdtempSync(join(env.dir, 'uploaded-'));
        await extract7z(archivePath, '7z', out, {});
        uploads.push({
            fileName,
            entries: (await list7z(archivePath, '7z')).map((e) => e.path),
            collection: JSON.parse(readFileSync(join(out, BUNDLE_JSON), 'utf8')) as VortexCollection,
        });
        options?.onStep?.({ step: 'upload', sentBytes: 10, totalBytes: 10 });
        options?.onStep?.({ step: 'waiting' });
        return `upload-${uploads.length}`;
    };
    env.core.nexus.createCollectionDraft = async (request) => {
        drafts.push(request);
        return answerDraft(request);
    };
});
afterEach(async () => {
    await env.cleanup();
});

async function installNexus(modId: number, fileId: number): Promise<Buffer> {
    const archive = buildZip([{ name: `mod${modId}-${fileId}.pak`, data: `${fileId}` }]);
    const list = env.nexusFiles.get(modId) ?? [];
    list.push({ file: nexusFile(fileId, { fileName: `Mod${modId}-${fileId}.zip`, name: `Main File ${modId}`, version: `${fileId}.0` }), archive });
    env.nexusFiles.set(modId, list);
    await env.waitJob((await mods.installNexus({ gameId: GAME_ID, modId, fileId })).jobId);
    return archive;
}

async function installLocal(name: string): Promise<void> {
    const archivePath = join(env.dir, 'downloads', `${name}.zip`);
    await placeFile(archivePath, buildZip([{ name: `${name}.pak`, data: name }]));
    await env.waitJob((await mods.installLocal({ gameId: GAME_ID, archivePath })).jobId);
}

/** Two Nexus mods (the second switched off) and a local one, saved as "Co-op Night". */
async function saveCoop(description = 'For Friday.'): Promise<{ first: Buffer }> {
    const first = await installNexus(1, 11);
    await installNexus(2, 21);
    await installLocal('mine');
    await mods.setEnabled(GAME_ID, 'nexus:2', false);
    await mods.collections.save(GAME_ID, { name: 'Co-op Night', description, author: '', version: '1.2' });
    return { first };
}

const publish = async (name = 'Co-op Night'): Promise<unknown> => env.waitJob(mods.publishCollection(GAME_ID, name).jobId);
const stored = (): { name: string; published?: unknown }[] => (JSON.parse(readFileSync(join(env.dir, 'state', COLLECTIONS_FILE), 'utf8')) as { games: Record<string, { name: string; published?: unknown }[]> }).games[GAME_ID] ?? [];
const adultPages = (ids: number[]): void => {
    const getMod = env.core.nexus.getMod.bind(env.core.nexus);
    env.core.nexus.getMod = async (slug, modId, options): Promise<NexusMod> => ({ ...(await getMod(slug, modId, options)), adult: ids.includes(modId) });
};

/** The fields Vortex's collection schema requires (ICollection.schema.json of Nexus-Mods/extension-collections), copied here. */
const VORTEX_REQUIRED = {
    collection: ['info', 'mods', 'modRules'],
    info: ['author', 'authorUrl', 'name', 'description', 'installInstructions', 'domainName'],
    mod: ['name', 'version', 'optional', 'domainName', 'source'],
    source: ['type'],
    sourceTypes: ['browse', 'manual', 'direct', 'nexus', 'bundle'],
    updatePolicies: ['exact', 'latest', 'prefer'],
} as const;

function expectVortexShape(collection: VortexCollection): void {
    const has = (value: object, keys: readonly string[]): void => {
        for (const key of keys) expect(value, `missing ${key}`).toHaveProperty(key);
    };
    has(collection, VORTEX_REQUIRED.collection);
    has(collection.info, VORTEX_REQUIRED.info);
    for (const key of VORTEX_REQUIRED.info) expect(typeof collection.info[key]).toBe('string');
    expect(Array.isArray(collection.modRules)).toBe(true);
    for (const mod of collection.mods) {
        has(mod, VORTEX_REQUIRED.mod);
        has(mod.source, VORTEX_REQUIRED.source);
        expect(typeof mod.name).toBe('string');
        expect(typeof mod.version).toBe('string');
        expect(typeof mod.optional).toBe('boolean');
        expect(VORTEX_REQUIRED.sourceTypes).toContain(mod.source.type);
        expect(VORTEX_REQUIRED.updatePolicies).toContain(mod.source.updatePolicy);
        expect(typeof mod.source.modId).toBe('number');
        expect(typeof mod.source.fileId).toBe('number');
        if (mod.source.md5 !== undefined) expect(mod.source.md5).toMatch(/^[0-9a-f]{32}$/);
        if (mod.source.fileSize !== undefined) expect(typeof mod.source.fileSize).toBe('number');
    }
}

const input = (): BundleInput => ({
    gameKey: 'palworld',
    domainName: 'palworld',
    info: { name: 'Co-op Night', description: 'For Friday.', author: 'Dekita', authorUrl: 'https://www.nexusmods.com/users/72', version: '1.2' },
    loaders: [{ kind: 'ue4ss', version: 'v3.0.1' }],
    mods: [
        { modId: 1, fileId: 11, name: 'Mod One', version: '1.0', enabled: true, author: 'a', adult: false, md5: 'd41d8cd98f00b204e9800998ecf8427e', sizeBytes: 2048, logicalFilename: 'Main File' },
        { modId: 2, fileId: 21, name: 'Mod Two', version: '', enabled: false, adult: true },
    ],
});

describe('the collection bundle', () => {
    it('is the collection.json Vortex reads: every required field, mods by page and file, off as optional', () => {
        const collection = vortexCollection(input());
        expectVortexShape(collection);
        expect(collection.info).toEqual({ author: 'Dekita', authorUrl: 'https://www.nexusmods.com/users/72', name: 'Co-op Night', description: 'For Friday.', installInstructions: '', domainName: 'palworld' });
        expect(collection.mods).toEqual([
            { name: 'Mod One', version: '1.0', optional: false, domainName: 'palworld', author: 'a', source: { type: 'nexus', modId: 1, fileId: 11, md5: 'd41d8cd98f00b204e9800998ecf8427e', fileSize: 2048, logicalFilename: 'Main File', updatePolicy: 'exact' } },
            // Nothing known about the file: no md5, size or name is made up.
            { name: 'Mod Two', version: '', optional: true, domainName: 'palworld', source: { type: 'nexus', modId: 2, fileId: 21, updatePolicy: 'exact', adultContent: true } },
        ]);
        expect(collection.modRules).toEqual([]);
    });

    it('carries the app’s own collection file, which the app reads back with loaders and switches', () => {
        const own = parseCollection(JSON.stringify(vortexCollection(input()).ueModHub));
        expect(own.gameKey).toBe('palworld');
        expect(own.loaders).toEqual([{ kind: 'ue4ss', version: 'v3.0.1' }]);
        expect(own.mods.map((m) => [m.modId, m.fileId, m.enabled])).toEqual([
            [1, 11, true],
            [2, 21, false],
        ]);
    });

    it('is the same list in the API’s shape, adult when any mod is', () => {
        const payload = collectionPayload(input());
        expect(payload.adult_content).toBe(true);
        expect(payload.collection_schema_id).toBe(1);
        expect(payload.collection_manifest.info).toEqual({ author: 'Dekita', author_url: 'https://www.nexusmods.com/users/72', name: 'Co-op Night', description: 'For Friday.', domain_name: 'palworld' });
        expect(payload.collection_manifest.mods).toEqual([
            { name: 'Mod One', version: '1.0', optional: false, domain_name: 'palworld', author: 'a', source: { type: 'nexus', mod_id: '1', file_id: '11', md5: 'd41d8cd98f00b204e9800998ecf8427e', update_policy: 'exact', logical_filename: 'Main File' } },
            { name: 'Mod Two', version: '', optional: true, domain_name: 'palworld', source: { type: 'nexus', mod_id: '2', file_id: '21', update_policy: 'exact', adult_content: true } },
        ]);
        expect(collectionPayload({ ...input(), mods: input().mods.slice(0, 1) }).adult_content).toBe(false);
    });

    it('packs collection.json alone into a .7z', async () => {
        const dir = mkdtempSync(join(env.dir, 'bundle-'));
        const archive = await writeBundle(dir, vortexCollection(input()));
        expect(archive.endsWith('collection.7z')).toBe(true);
        expect((await list7z(archive, '7z')).map((e) => e.path)).toEqual(['collection.json']);
    });
});

describe('before publishing', () => {
    it('shows the account, what goes in and what stays out, and sends nothing', async () => {
        await saveCoop();
        expect(await mods.publishPreview(GAME_ID, 'co-op night')).toEqual({ name: 'Co-op Night', account: 'Dekita', modCount: 1, offCount: 0, localCount: 1, unknownCount: 0, gone: [], adult: false, published: null });
        expect(uploads).toHaveLength(0);
        expect(drafts).toHaveLength(0);
    });

    it('is adult when any mod in it is', async () => {
        await saveCoop();
        // Mod 2 is switched off and stays out, so it does not count.
        adultPages([2]);
        expect((await mods.publishPreview(GAME_ID, 'Co-op Night')).adult).toBe(false);
        adultPages([1]);
        expect((await mods.publishPreview(GAME_ID, 'Co-op Night')).adult).toBe(true);
    });

    it('needs a signed-in account that Nexus has confirmed', async () => {
        await saveCoop();
        env.nexusState = { hasKey: false, account: null, rateLimits: null };
        await expect(mods.publishPreview(GAME_ID, 'Co-op Night')).rejects.toMatchObject({ code: 'NEXUS_NO_KEY' });
        env.nexusState = { hasKey: true, account: null, rateLimits: null };
        await expect(mods.publishPreview(GAME_ID, 'Co-op Night')).rejects.toMatchObject({ code: 'NEXUS_KEY_INVALID' });
        await expect(publish()).rejects.toMatchObject({ code: 'NEXUS_KEY_INVALID' });
        expect(uploads).toHaveLength(0);
    });

    it('needs a description, a name the site takes and a mod from Nexus Mods', async () => {
        await saveCoop('');
        await expect(mods.publishPreview(GAME_ID, 'Co-op Night')).rejects.toMatchObject({ code: 'INVALID_ARGS', message: expect.stringContaining('description') });
        await mods.collections.save(GAME_ID, { name: 'ab', description: 'x' });
        await expect(mods.publishPreview(GAME_ID, 'ab')).rejects.toMatchObject({ code: 'INVALID_ARGS', message: expect.stringContaining('3 to 36') });
        await mods.collections.save(GAME_ID, { name: 'A name that is far too long for the site to take', description: 'x' });
        await expect(mods.publishPreview(GAME_ID, 'A name that is far too long for the site to take')).rejects.toMatchObject({ code: 'INVALID_ARGS' });
        await expect(mods.publishPreview(GAME_ID, 'Nope')).rejects.toMatchObject({ code: 'NOT_FOUND' });

        await mods.uninstall(GAME_ID, 'nexus:1');
        await mods.uninstall(GAME_ID, 'nexus:2');
        await mods.collections.save(GAME_ID, { name: 'Only Local', description: 'x' });
        await expect(mods.publishPreview(GAME_ID, 'Only Local')).rejects.toMatchObject({ code: 'INVALID_ARGS', message: expect.stringContaining('no mods from Nexus Mods') });
        await expect(publish('Only Local')).rejects.toMatchObject({ code: 'INVALID_ARGS' });
        expect(uploads).toHaveLength(0);
    });

    it('leaves out a mod that is gone from Nexus Mods and names it, and refuses only when none is left', async () => {
        await saveCoop();
        await installNexus(3, 31);
        await mods.collections.update(GAME_ID, 'Co-op Night');
        const getMod = env.core.nexus.getMod.bind(env.core.nexus);
        let gone = (modId: number): boolean => modId === 3;
        env.core.nexus.getMod = async (slug, modId, options) => {
            if (gone(modId)) throw new AppError('NOT_FOUND', 'Not found on Nexus Mods.');
            return getMod(slug, modId, options);
        };
        const preview = await mods.publishPreview(GAME_ID, 'Co-op Night');
        expect(preview).toMatchObject({ modCount: 1, unknownCount: 0 });
        expect(preview.gone).toHaveLength(1);
        await expect(publish()).resolves.toMatchObject({ revision: 1 });

        gone = () => true;
        await expect(mods.publishPreview(GAME_ID, 'Co-op Night')).rejects.toMatchObject({ code: 'INVALID_ARGS', message: expect.stringContaining('nothing to publish') });
    });
});

describe('publishing a saved collection', () => {
    it('uploads the bundle, creates a draft collection and remembers where it is', async () => {
        const { first } = await saveCoop();
        const result = await publish();
        expect(result).toEqual({ url: 'https://www.nexusmods.com/games/palworld/collections/abc123', revision: 1 });

        expect(uploads).toHaveLength(1);
        const [upload] = uploads as [(typeof uploads)[number]];
        expect(upload.fileName).toBe('collection.7z');
        // Only the list: never a mod, and never the local mod.
        expect(upload.entries).toEqual(['collection.json']);
        expectVortexShape(upload.collection);
        expect(upload.collection.info).toMatchObject({ name: 'Co-op Night', description: 'For Friday.', author: 'Dekita', authorUrl: 'https://www.nexusmods.com/users/72', domainName: 'palworld' });
        expect(upload.collection.mods.map((m) => [m.source.modId, m.source.fileId, m.optional, m.source.logicalFilename])).toEqual([
            [1, 11, false, 'Main File 1'],
        ]);
        // Mod 2 is switched off in the collection: it stays out of what is published.
        expect(JSON.stringify(upload.collection.mods)).not.toContain('Main File 2');
        // The MD5 and size are those of the archive the app downloaded.
        expect(upload.collection.mods[0]?.source.md5).toBe(createHash('md5').update(first).digest('hex'));
        expect(upload.collection.mods[0]?.source.fileSize).toBe(first.length);
        expect(JSON.stringify(upload.collection)).not.toContain('mine');

        expect(drafts).toHaveLength(1);
        expect(drafts[0]).toMatchObject({ uploadId: 'upload-1', collectionId: null, payload: { adult_content: false, collection_schema_id: 1 } });
        expect(drafts[0]?.payload.collection_manifest.mods.map((m) => [m.source.mod_id, m.source.file_id, m.optional])).toEqual([
            ['1', '11', false],
        ]);

        expect((await mods.collections.list(GAME_ID)).find((c) => c.info.name === 'Co-op Night')?.published).toEqual({ revision: 1, url: 'https://www.nexusmods.com/games/palworld/collections/abc123' });
        const job = env.core.jobs.list().find((j) => j.kind === 'publish');
        expect(job).toMatchObject({ state: 'done', subject: { kind: 'collection', gameId: GAME_ID, name: 'Co-op Night' } });
        expect(job?.notices.join(' ')).toContain('https://www.nexusmods.com/games/palworld/collections/abc123');
        expect(job?.log.some((line) => line.text.includes('Uploaded'))).toBe(true);
        // The bundle was built in the temp folder and is gone again.
        expect(readdirSync(env.tempDir).filter((name) => name.startsWith('publish-'))).toEqual([]);
    });

    it('marks the collection adult when a mod in it is', async () => {
        await saveCoop();
        adultPages([1]);
        await publish();
        expect(drafts[0]?.payload.adult_content).toBe(true);
        expect(drafts[0]?.payload.collection_manifest.mods[0]?.source.adult_content).toBe(true);
    });

    it('adds a revision to the same collection when published again, also after it was saved again', async () => {
        await saveCoop();
        await publish();
        await mods.collections.save(GAME_ID, { name: 'co-op night', description: 'Now with more.', version: '1.3' });
        expect((await mods.publishPreview(GAME_ID, 'Co-op Night')).published).toEqual({ revision: 1, url: 'https://www.nexusmods.com/games/palworld/collections/abc123' });
        await expect(publish('co-op night')).resolves.toEqual({ url: 'https://www.nexusmods.com/games/palworld/collections/abc123', revision: 2 });

        expect(drafts.map((d) => d.collectionId)).toEqual([null, '4242']);
        expect(uploads).toHaveLength(2);
        expect((await mods.collections.list(GAME_ID))[0]?.published?.revision).toBe(2);
    });

    it('asks before creating a new collection when the published one is gone, and reuses the upload', async () => {
        await saveCoop();
        await publish();
        answerDraft = (request) => {
            if (request.collectionId !== null) throw new CollectionGone();
            return { collectionId: '5000', slug: 'newslug', revisionNumber: 1, revisionStatus: 'draft' };
        };
        const { jobId } = mods.publishCollection(GAME_ID, 'Co-op Night');
        const question = await waitForQuestion(jobId);
        expect(question.defaultChoice).toBe('stop');
        env.core.jobs.answer(jobId, question.id, 'create');
        await expect(env.waitJob(jobId)).resolves.toEqual({ url: 'https://www.nexusmods.com/games/palworld/collections/newslug', revision: 1 });
        expect(drafts.map((d) => [d.collectionId, d.uploadId])).toEqual([
            [null, 'upload-1'],
            ['4242', 'upload-2'],
            [null, 'upload-2'],
        ]);
        expect(uploads).toHaveLength(2);
    });

    it('creates nothing when the user stops at that question, and keeps what it knew', async () => {
        await saveCoop();
        await publish();
        answerDraft = () => {
            throw new CollectionGone();
        };
        const { jobId } = mods.publishCollection(GAME_ID, 'Co-op Night');
        const question = await waitForQuestion(jobId);
        env.core.jobs.answer(jobId, question.id, 'stop');
        await expect(env.waitJob(jobId)).rejects.toMatchObject({ code: 'CANCELLED' });
        expect(drafts).toHaveLength(2);
        expect(stored().find((c) => c.name === 'Co-op Night')?.published).toMatchObject({ collectionId: '4242', revision: 1 });
    });

    it('refuses a second publish of the same collection while one is running, and allows it afterwards', async () => {
        await saveCoop();
        let release: () => void = () => undefined;
        const held = new Promise<void>((resolve) => (release = resolve));
        const upload = env.core.nexus.uploadCollectionBundle.bind(env.core.nexus);
        env.core.nexus.uploadCollectionBundle = async (...args) => {
            await held;
            return upload(...args);
        };
        const first = mods.publishCollection(GAME_ID, 'Co-op Night');
        expect(() => mods.publishCollection(GAME_ID, 'CO-OP NIGHT')).toThrowError(expect.objectContaining({ code: 'BUSY' }));
        release();
        await env.waitJob(first.jobId);
        expect(drafts).toHaveLength(1);
        await publish();
        expect(drafts.map((d) => d.collectionId)).toEqual([null, '4242']);
    });

    it('creates no draft when the upload fails or is cancelled, and can be tried again', async () => {
        await saveCoop();
        const upload = env.core.nexus.uploadCollectionBundle.bind(env.core.nexus);
        env.core.nexus.uploadCollectionBundle = async () => Promise.reject(new AppError('NEXUS_ERROR', 'Nexus Mods did not accept the request to upload the collection.'));
        await expect(publish()).rejects.toMatchObject({ code: 'NEXUS_ERROR' });
        expect(drafts).toHaveLength(0);
        expect(stored()[0]?.published).toBeUndefined();

        env.core.nexus.uploadCollectionBundle = async (_path, _name, options) =>
            new Promise((_resolve, reject) => options?.signal?.addEventListener('abort', () => reject(new AppError('CANCELLED', 'Publishing cancelled'))));
        const { jobId } = mods.publishCollection(GAME_ID, 'Co-op Night');
        await new Promise((resolve) => setTimeout(resolve, 50));
        env.core.jobs.cancel(jobId);
        await expect(env.waitJob(jobId)).rejects.toMatchObject({ code: 'CANCELLED' });
        expect(drafts).toHaveLength(0);

        env.core.nexus.uploadCollectionBundle = upload;
        await publish();
        expect(drafts).toHaveLength(1);
    });

    it('does not ask for the draft again when creating it fails', async () => {
        await saveCoop();
        answerDraft = () => {
            throw new AppError('NETWORK', 'The connection to Nexus Mods was lost while it was creating the draft.');
        };
        await expect(publish()).rejects.toMatchObject({ code: 'NETWORK' });
        expect(drafts).toHaveLength(1);
        expect(stored()[0]?.published).toBeUndefined();
    });
});

async function waitForQuestion(jobId: string): Promise<{ id: string; defaultChoice: string }> {
    for (let i = 0; i < 400; i++) {
        const question = env.core.jobs.list().find((j) => j.id === jobId)?.question;
        if (question) return question;
        await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('the job never asked');
}
