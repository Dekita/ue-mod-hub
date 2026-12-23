/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/nexus/publish.test.ts
*
* Tests for publishing a collection through the Nexus Mods API v3, against a faked server: the
* order of the calls for a small and a large archive, the headers the storage links are signed
* over, waiting for the upload, creating a collection or a revision, what the user is told when
* Nexus refuses, stopping half way, and that the draft is never asked for twice.
*
* Nothing here reaches Nexus Mods: every request is answered by the fake below.
*
*/
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '@shared/errors';
import { CollectionGone, SINGLE_PART_MAX_BYTES, createDraft, uploadBundle } from './publish';
import type { CollectionPayload, PublishOptions, UploadStep } from './publish';
import { createNexusServiceImpl } from './service';
import { fakeCore } from './testing/fakes';

const API = 'https://api.nexusmods.com/v3';
const STORE = 'https://storage.test';
const UPLOAD_ID = '0b9f6c1e-3d53-4f0a-9c59-6f1f1f0a2b77';
const KEY = 'secret-key';

interface Seen {
    method: string;
    url: string;
    headers: Record<string, string>;
    text: string | null;
    bytes: Buffer | null;
}
type Answer = (request: Seen) => Response | Promise<Response>;

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const problem = (status: number, detail: string, errors?: { detail: string; pointer: string }[]): Response =>
    new Response(JSON.stringify({ type: 'about:blank', title: 'Problem', status, detail, instance: '/x', ...(errors ? { errors } : {}) }), { status, headers: { 'content-type': 'application/problem+json' } });

/** Answers by "METHOD url-without-query"; a list of answers is used one per request, the last one from then on. */
function fakeServer(routes: Record<string, Answer | Answer[]>) {
    const requests: Seen[] = [];
    const used = new Map<string, number>();
    const impl = async (input: string, init?: RequestInit): Promise<Response> => {
        if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
        const url = new URL(input);
        const body = init?.body;
        const seen: Seen = {
            method: init?.method ?? 'GET',
            url: `${url.origin}${url.pathname}`,
            headers: Object.fromEntries(new Headers(init?.headers).entries()),
            text: typeof body === 'string' ? body : null,
            bytes: body instanceof Uint8Array ? Buffer.from(body) : null,
        };
        requests.push(seen);
        const key = `${seen.method} ${seen.url}`;
        const route = routes[key];
        if (!route) return json({ detail: `no route for ${key}` }, 599);
        const index = used.get(key) ?? 0;
        used.set(key, index + 1);
        const answer = Array.isArray(route) ? (route[Math.min(index, route.length - 1)] as Answer) : route;
        return answer(seen);
    };
    const calls = (): string[] => requests.map((r) => `${r.method} ${r.url.replace(API, '').replace(STORE, 'store:')}`);
    return { impl, requests, calls, count: (key: string) => requests.filter((r) => `${r.method} ${r.url}` === key).length };
}

const upload = (state: string, extra: Record<string, unknown> = {}) => ({ data: { id: UPLOAD_ID, user: { id: '7' }, state, ...extra } });

const payload: CollectionPayload = {
    adult_content: false,
    collection_schema_id: 1,
    collection_manifest: {
        info: { author: 'Dek', author_url: 'https://www.nexusmods.com/users/7', name: 'Co-op Night', description: 'For Fridays.', domain_name: 'palworld' },
        mods: [{ name: 'Mod A', version: '1.0', optional: false, domain_name: 'palworld', source: { type: 'nexus', mod_id: '11', file_id: '110', update_policy: 'exact' } }],
    },
};

let dir = '';
let archive = '';
const CONTENT = Buffer.from('a collection archive, as far as this test cares');
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'umh-publish-'));
    archive = join(dir, 'collection.7z');
    writeFileSync(archive, CONTENT);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const options = (extra: Partial<PublishOptions> = {}): PublishOptions => ({ appVersion: '9.9.9', apiKey: KEY, pollIntervalMs: 1, retryDelayMs: 1, singlePartMaxBytes: SINGLE_PART_MAX_BYTES, ...extra });

/** The routes of an upload that goes well, in three parts. */
const multipartRoutes = (): Record<string, Answer | Answer[]> => {
    const part = (n: number): Answer => () => new Response(null, { status: 200, headers: { etag: `"tag${n}"` } });
    return {
        [`POST ${API}/uploads/multipart`]: () => json(upload('created', { part_size_bytes: 20, part_presigned_urls: [`${STORE}/p1?sig=1`, `${STORE}/p2?sig=2`, `${STORE}/p3?sig=3`], complete_presigned_url: `${STORE}/complete?sig=c` }), 201),
        [`PUT ${STORE}/p1`]: part(1),
        [`PUT ${STORE}/p2`]: part(2),
        [`PUT ${STORE}/p3`]: part(3),
        [`POST ${STORE}/complete`]: () => new Response('<CompleteMultipartUploadResult/>', { status: 200 }),
        [`POST ${API}/uploads/${UPLOAD_ID}/finalise`]: () => json(upload('created')),
        [`GET ${API}/uploads/${UPLOAD_ID}`]: () => json(upload('available')),
    };
};

/** The routes of an upload that goes well, in one part. */
const singlePartRoutes = (): Record<string, Answer | Answer[]> => ({
    [`POST ${API}/uploads`]: () => json(upload('created', { presigned_url: `${STORE}/single?X-Amz-Signature=abc` }), 201),
    [`PUT ${STORE}/single`]: () => new Response(null, { status: 200 }),
    [`POST ${API}/uploads/${UPLOAD_ID}/finalise`]: () => json(upload('created')),
    [`GET ${API}/uploads/${UPLOAD_ID}`]: () => json(upload('available')),
});

describe('uploading a collection archive', () => {
    it('sends a small archive in one part, with its MD5, then finalises and waits until it is available', async () => {
        const server = fakeServer({
            ...singlePartRoutes(),
            [`GET ${API}/uploads/${UPLOAD_ID}`]: [() => json(upload('created')), () => json(upload('created')), () => json(upload('available'))],
        });
        const steps: UploadStep['step'][] = [];
        const id = await uploadBundle(server.impl, options({ onStep: (s) => steps.push(s.step) }), archive, 'collection.7z');

        expect(id).toBe(UPLOAD_ID);
        expect(server.calls()).toEqual(['POST /uploads', 'PUT store:/single', `POST /uploads/${UPLOAD_ID}/finalise`, `GET /uploads/${UPLOAD_ID}`, `GET /uploads/${UPLOAD_ID}`, `GET /uploads/${UPLOAD_ID}`]);
        expect(steps).toEqual(['upload', 'upload', 'finalise', 'waiting']);

        const md5 = createHash('md5').update(CONTENT);
        const [create, put] = server.requests as [Seen, Seen];
        expect(JSON.parse(create.text ?? '')).toEqual({ size_bytes: CONTENT.length, filename: 'collection.7z', md5: md5.copy().digest('hex') });
        expect(create.headers).toMatchObject({ apikey: KEY, 'application-name': 'UE Mod Hub', 'application-version': '9.9.9', 'content-type': 'application/json' });
        expect(put.bytes?.equals(CONTENT)).toBe(true);
        expect(put.headers['content-disposition']).toBe('attachment; filename="collection.7z"');
        expect(put.headers['content-md5']).toBe(md5.digest('base64'));
        expect(put.headers['content-type']).toBe('application/octet-stream');
    });

    it('never sends the API key or the app’s name to the storage links', async () => {
        const server = fakeServer(singlePartRoutes());
        await uploadBundle(server.impl, options(), archive, 'collection.7z');
        const put = server.requests.find((r) => r.method === 'PUT') as Seen;
        expect(Object.keys(put.headers).sort()).toEqual(['content-disposition', 'content-md5', 'content-type']);
        expect(JSON.stringify(put.headers)).not.toContain(KEY);
    });

    it('sends even a small archive in parts unless told otherwise', async () => {
        const server = fakeServer(multipartRoutes());
        await uploadBundle(server.impl, options({ singlePartMaxBytes: undefined }), archive, 'collection.7z');
        expect(server.count(`POST ${API}/uploads/multipart`)).toBe(1);
        expect(server.count(`POST ${API}/uploads`)).toBe(0);
    });

    it('sends an archive over the single-part limit in parts and completes it with their ETags', async () => {
        const server = fakeServer(multipartRoutes());
        await uploadBundle(server.impl, options({ singlePartMaxBytes: CONTENT.length - 1 }), archive, 'collection.7z');

        expect(server.calls()).toEqual(['POST /uploads/multipart', 'PUT store:/p1', 'PUT store:/p2', 'PUT store:/p3', 'POST store:/complete', `POST /uploads/${UPLOAD_ID}/finalise`, `GET /uploads/${UPLOAD_ID}`]);
        expect(JSON.parse(server.requests[0]?.text ?? '')).toEqual({ size_bytes: CONTENT.length, filename: 'collection.7z' });
        const parts = server.requests.filter((r) => r.method === 'PUT').map((r) => r.bytes ?? Buffer.alloc(0));
        expect(parts.map((p) => p.length)).toEqual([20, 20, CONTENT.length - 40]);
        expect(Buffer.concat(parts).equals(CONTENT)).toBe(true);
        const complete = server.requests.find((r) => r.url === `${STORE}/complete`) as Seen;
        expect(complete.headers['content-type']).toBe('application/xml');
        expect(complete.text).toContain('<PartNumber>2</PartNumber>\n    <ETag>"tag2"</ETag>');
        expect(complete.text?.match(/<Part>/g)).toHaveLength(3);
    });

    it('uses one part up to the limit and parts only above it', async () => {
        const server = fakeServer(singlePartRoutes());
        await uploadBundle(server.impl, options({ singlePartMaxBytes: CONTENT.length }), archive, 'collection.7z');
        expect(server.count(`POST ${API}/uploads`)).toBe(1);
        expect(server.count(`POST ${API}/uploads/multipart`)).toBe(0);
    });

    it('refuses an archive over the size limit before anything is sent', async () => {
        const server = fakeServer(singlePartRoutes());
        await expect(uploadBundle(server.impl, options({ maxBytes: 10 }), archive, 'collection.7z')).rejects.toMatchObject({ code: 'INVALID_ARGS', message: expect.stringContaining('too large') });
        expect(server.requests).toHaveLength(0);
    });

    it('sends the same bytes again when the transfer drops, and looks at the upload before finalising twice', async () => {
        const server = fakeServer({
            ...singlePartRoutes(),
            [`PUT ${STORE}/single`]: [
                () => {
                    throw new TypeError('socket hang up');
                },
                () => new Response(null, { status: 200 }),
            ],
            // The answer to the first finalise is lost; the upload turns out to be closed already.
            [`POST ${API}/uploads/${UPLOAD_ID}/finalise`]: () => {
                throw new TypeError('socket hang up');
            },
        });
        await expect(uploadBundle(server.impl, options(), archive, 'collection.7z')).resolves.toBe(UPLOAD_ID);
        expect(server.count(`POST ${API}/uploads`)).toBe(1);
        expect(server.count(`PUT ${STORE}/single`)).toBe(2);
        expect(server.count(`POST ${API}/uploads/${UPLOAD_ID}/finalise`)).toBe(1);
    });

    it('gives up when the upload never becomes available', async () => {
        const server = fakeServer({ ...singlePartRoutes(), [`GET ${API}/uploads/${UPLOAD_ID}`]: () => json(upload('created')) });
        await expect(uploadBundle(server.impl, options({ pollAttempts: 3 }), archive, 'collection.7z')).rejects.toMatchObject({ code: 'NEXUS_ERROR', message: expect.stringContaining('in time') });
        expect(server.count(`GET ${API}/uploads/${UPLOAD_ID}`)).toBe(3);
    });

    it('stops in the middle of the transfer when cancelled, and asks for nothing more', async () => {
        const controller = new AbortController();
        const server = fakeServer({
            ...singlePartRoutes(),
            [`PUT ${STORE}/single`]: () => {
                controller.abort();
                throw new DOMException('aborted', 'AbortError');
            },
        });
        await expect(uploadBundle(server.impl, options({ signal: controller.signal }), archive, 'collection.7z')).rejects.toMatchObject({ code: 'CANCELLED' });
        expect(server.calls()).toEqual(['POST /uploads', 'PUT store:/single']);
    });

    it('stops while waiting for the upload when cancelled', async () => {
        const controller = new AbortController();
        const server = fakeServer({
            ...singlePartRoutes(),
            [`GET ${API}/uploads/${UPLOAD_ID}`]: () => {
                controller.abort();
                return json(upload('created'));
            },
        });
        await expect(uploadBundle(server.impl, options({ signal: controller.signal, pollIntervalMs: 60_000 }), archive, 'collection.7z')).rejects.toMatchObject({ code: 'CANCELLED' });
        expect(server.count(`GET ${API}/uploads/${UPLOAD_ID}`)).toBe(1);
    });

    it.each([
        [401, 'NEXUS_KEY_INVALID', 'rejected the API key'],
        [403, 'FORBIDDEN', 'did not allow this account'],
        [422, 'NEXUS_ERROR', 'did not accept'],
    ])('says what Nexus said when it answers %i to the upload', async (status, code, text) => {
        const server = fakeServer({ [`POST ${API}/uploads`]: () => problem(status, 'The filename is not allowed.') });
        const error = await uploadBundle(server.impl, options(), archive, 'collection.7z').catch((e: unknown) => e);
        expect(error).toBeInstanceOf(AppError);
        expect(error).toMatchObject({ code });
        expect((error as AppError).message).toContain(text);
        expect((error as AppError).message).toContain('Nexus Mods says: The filename is not allowed.');
        expect(server.requests).toHaveLength(1);
    });

    it('refuses a storage link that is not https', async () => {
        const server = fakeServer({ [`POST ${API}/uploads`]: () => json(upload('created', { presigned_url: 'http://storage.test/single' }), 201) });
        await expect(uploadBundle(server.impl, options(), archive, 'collection.7z')).rejects.toMatchObject({ code: 'NEXUS_ERROR' });
        expect(server.requests).toHaveLength(1);
    });
});

describe('creating the draft', () => {
    const created = { data: { id: '4242', slug: 'abc123', revision_id: '900', revision_number: 1, revision_status: 'draft' } };

    it('creates a new collection from the upload', async () => {
        const server = fakeServer({ [`POST ${API}/collections`]: () => json(created) });
        const result = await createDraft(server.impl, options(), { uploadId: UPLOAD_ID, collectionId: null, payload });
        expect(result).toEqual({ collectionId: '4242', slug: 'abc123', revisionNumber: 1, revisionStatus: 'draft' });
        const request = server.requests[0] as Seen;
        expect(JSON.parse(request.text ?? '')).toEqual({ upload_id: UPLOAD_ID, collection_data: payload });
        expect(request.headers.apikey).toBe(KEY);
    });

    it('adds a revision to a collection that was published before', async () => {
        const server = fakeServer({ [`POST ${API}/collections/4242/revisions`]: () => json({ data: { id: '901', collection_id: '4242', revision_number: 2, revision_status: 'draft' } }) });
        const result = await createDraft(server.impl, options(), { uploadId: UPLOAD_ID, collectionId: '4242', payload });
        expect(result).toEqual({ collectionId: '4242', slug: null, revisionNumber: 2, revisionStatus: 'draft' });
        expect(server.calls()).toEqual(['POST /collections/4242/revisions']);
    });

    it('reports a collection that is gone, having created nothing', async () => {
        const server = fakeServer({ [`POST ${API}/collections/4242/revisions`]: () => problem(404, 'Not found') });
        await expect(createDraft(server.impl, options(), { uploadId: UPLOAD_ID, collectionId: '4242', payload })).rejects.toBeInstanceOf(CollectionGone);
        expect(server.requests).toHaveLength(1);
    });

    it('names the fields Nexus refused (422)', async () => {
        const server = fakeServer({
            [`POST ${API}/collections`]: () => problem(422, 'Validation failed', [{ detail: 'is not a known mod', pointer: '/collection_data/collection_manifest/mods/0/source/mod_id' }]),
        });
        const error = (await createDraft(server.impl, options(), { uploadId: UPLOAD_ID, collectionId: null, payload }).catch((e: unknown) => e)) as AppError;
        expect(error.code).toBe('NEXUS_ERROR');
        expect(error.message).toContain('Validation failed');
        expect(error.message).toContain('/collection_data/collection_manifest/mods/0/source/mod_id: is not a known mod');
    });

    it.each([
        [401, 'NEXUS_KEY_INVALID'],
        [403, 'FORBIDDEN'],
    ])('answers %i with its own error and the server’s words', async (status, code) => {
        const server = fakeServer({ [`POST ${API}/collections`]: () => problem(status, 'This key cannot publish collections.') });
        const error = (await createDraft(server.impl, options(), { uploadId: UPLOAD_ID, collectionId: null, payload }).catch((e: unknown) => e)) as AppError;
        expect(error.code).toBe(code);
        expect(error.message).toContain('This key cannot publish collections.');
    });

    it('keeps the server’s words to one plain line', async () => {
        const server = fakeServer({ [`POST ${API}/collections`]: () => problem(422, 'line one\nline two‮ reversed') });
        const error = (await createDraft(server.impl, options(), { uploadId: UPLOAD_ID, collectionId: null, payload }).catch((e: unknown) => e)) as AppError;
        expect(error.message).toContain('line one line two reversed');
    });

    it('asks once and never again when the connection drops, and says the draft may exist', async () => {
        const server = fakeServer({
            [`POST ${API}/collections`]: () => {
                throw new TypeError('socket hang up');
            },
        });
        const error = (await createDraft(server.impl, options(), { uploadId: UPLOAD_ID, collectionId: null, payload }).catch((e: unknown) => e)) as AppError;
        expect(error.code).toBe('NETWORK');
        expect(error.message).toContain('cannot tell whether the draft was created');
        expect(server.count(`POST ${API}/collections`)).toBe(1);
    });

    it('asks once and never again when Nexus fails (5xx)', async () => {
        const server = fakeServer({ [`POST ${API}/collections`]: () => json({ detail: 'oops' }, 503) });
        await expect(createDraft(server.impl, options(), { uploadId: UPLOAD_ID, collectionId: null, payload })).rejects.toMatchObject({ code: 'NEXUS_ERROR', message: expect.stringContaining('cannot tell') });
        expect(server.count(`POST ${API}/collections`)).toBe(1);
    });

    it('is seen through even when the user cancels meanwhile', async () => {
        const controller = new AbortController();
        const server = fakeServer({
            [`POST ${API}/collections`]: (request) => {
                controller.abort();
                // The request was not given the user's signal: only its own time limit.
                expect(request.method).toBe('POST');
                return json(created);
            },
        });
        const run = createDraft(server.impl, options({ signal: controller.signal }), { uploadId: UPLOAD_ID, collectionId: null, payload });
        await expect(run).resolves.toMatchObject({ collectionId: '4242' });
    });

    it('does not accept an answer it cannot read as a collection', async () => {
        const server = fakeServer({ [`POST ${API}/collections`]: () => json({ data: { id: '4242', slug: '../evil', revision_number: 1, revision_status: 'draft' } }) });
        await expect(createDraft(server.impl, options(), { uploadId: UPLOAD_ID, collectionId: null, payload })).rejects.toMatchObject({ code: 'NEXUS_ERROR', message: expect.stringContaining('could not be read') });
    });
});

describe('publishing through the Nexus service', () => {
    const VALIDATE = 'GET https://api.nexusmods.com/v1/users/validate.json';
    const account = { user_id: 7, name: 'Dek', is_premium: false, is_supporter: false, profile_url: null };

    it('needs a key, and one that Nexus has confirmed, before anything is sent to the upload API', async () => {
        const server = fakeServer({ ...singlePartRoutes(), [VALIDATE]: () => json({ message: 'no' }, 401) });
        const none = createNexusServiceImpl(fakeCore(dir).deps, { appVersion: '9.9.9', fetch: server.impl });
        await expect(none.uploadCollectionBundle(archive, 'collection.7z')).rejects.toMatchObject({ code: 'NEXUS_NO_KEY' });
        await expect(none.createCollectionDraft({ uploadId: UPLOAD_ID, collectionId: null, payload })).rejects.toMatchObject({ code: 'NEXUS_NO_KEY' });

        // A stored key that Nexus rejects: there is no account to publish under.
        const rejected = createNexusServiceImpl(fakeCore(dir, { key: KEY }).deps, { appVersion: '9.9.9', fetch: server.impl });
        rejected.state();
        await new Promise((resolve) => setTimeout(resolve, 20));
        await expect(rejected.uploadCollectionBundle(archive, 'collection.7z')).rejects.toMatchObject({ code: 'NEXUS_KEY_INVALID' });
        await expect(rejected.createCollectionDraft({ uploadId: UPLOAD_ID, collectionId: null, payload })).rejects.toMatchObject({ code: 'NEXUS_KEY_INVALID' });
        expect(server.requests.filter((r) => r.url.startsWith(API))).toHaveLength(0);
    });

    it('uploads and creates the draft with the signed-in account’s key', async () => {
        const server = fakeServer({
            ...multipartRoutes(),
            [VALIDATE]: () => json(account),
            [`POST ${API}/collections`]: () => json({ data: { id: 4242, slug: 'abc123', revision_id: '900', revision_number: 1, revision_status: 'draft' } }),
        });
        const service = createNexusServiceImpl(fakeCore(dir).deps, { appVersion: '9.9.9', fetch: server.impl });
        await service.setApiKey(KEY);
        const uploadId = await service.uploadCollectionBundle(archive, 'collection.7z');
        await expect(service.createCollectionDraft({ uploadId, collectionId: null, payload })).resolves.toEqual({ collectionId: '4242', slug: 'abc123', revisionNumber: 1, revisionStatus: 'draft' });
        expect(server.count(`POST ${API}/collections`)).toBe(1);
        await service.flushCache();
    });
});
