/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/nexus/publish.ts
*
* Publishes a collection to Nexus Mods through the API v3, as a draft the user finishes on the site:
*
*  - `POST /v3/uploads/multipart`: an upload session with presigned storage links, one per part.
*    The archive is PUT to them, with the headers the links are signed over. Always in parts, even
*    a small archive: it is what Vortex does. (`POST /v3/uploads`, one PUT up to 100 MiB, is kept
*    working but not used.)
*  - `POST /v3/uploads/{id}/finalise`, then `GET /v3/uploads/{id}` until its state is `available`.
*  - `POST /v3/collections` (a new collection) or `POST /v3/collections/{id}/revisions` (a new
*    revision of one): both create a draft revision from the upload.
*
* Everything here writes to the user's Nexus Mods account. Sending the same archive to the same
* link again is harmless, so the transfer, the finalise and the state checks are tried again after
* a dropped connection. Creating the collection is not: it is sent once, never again, and a
* connection lost during it is reported as "may have been created".
*
*/
import { createHash } from 'node:crypto';
import { open, readFile, stat } from 'node:fs/promises';
import { z } from 'zod';
import { AppError } from '@shared/errors';
import { plainLine } from '../games/catalog/user-configs';
import type { FetchLike } from '../net/http';
import { nexusHeaders } from './client';
import { NEXUS_V3_URL } from './v3';

/** The API's limit for a single PUT. The app always sends in parts (see uploadBundle); this is for the tests of the single-PUT path. */
export const SINGLE_PART_MAX_BYTES = 100 * 1024 * 1024;
/** The most the app uploads. A collection bundle holds a list of mods, never the mods: far below this. */
export const MAX_BUNDLE_BYTES = 512 * 1024 * 1024;

const API_TIMEOUT_MS = 30_000;
/** Creating the draft can take a while on the server, and is never tried again: it gets longer. */
const CREATE_TIMEOUT_MS = 120_000;
const TRANSFER_TIMEOUT_MS = 10 * 60_000;
const POLL_INTERVAL_MS = 2000;
/** Five minutes of state checks. */
const POLL_ATTEMPTS = 150;
const RETRY_DELAY_MS = 1500;
/** Tries of a step that is safe to send again. */
const SAFE_TRIES = 3;

// ───────────────────────────── what is sent ─────────────────────────────

/** Where a mod of the collection comes from (`CollectionManifestModSource`). */
export interface ManifestModSource {
    type: 'nexus';
    mod_id: string;
    file_id: string;
    md5?: string;
    update_policy: 'exact' | 'latest' | 'prefer';
    logical_filename?: string;
    adult_content?: boolean;
}

/** A mod of the collection (`CollectionManifestMod`). */
export interface ManifestMod {
    name: string;
    version: string;
    optional: boolean;
    domain_name: string;
    source: ManifestModSource;
    author?: string;
}

/** What a collection revision is created from (`CollectionPayload`). */
export interface CollectionPayload {
    adult_content: boolean;
    collection_schema_id: number;
    collection_manifest: {
        info: { author: string; author_url?: string; name: string; description?: string; domain_name: string };
        mods: ManifestMod[];
    };
}

export interface DraftRequest {
    /** An upload whose state is `available` (see uploadBundle). */
    uploadId: string;
    /** The collection that gets a new revision; null creates a new collection. */
    collectionId: string | null;
    payload: CollectionPayload;
}

export interface DraftResult {
    collectionId: string;
    /** Null for a new revision: the collection keeps the slug it has. */
    slug: string | null;
    revisionNumber: number;
    revisionStatus: string;
}

export type UploadStep = { step: 'upload'; sentBytes: number; totalBytes: number } | { step: 'finalise' } | { step: 'waiting' };

export interface PublishOptions {
    appVersion: string;
    apiKey: string;
    /** Stops the transfer and the waiting. Not the creation of the draft, which is always seen through. */
    signal?: AbortSignal;
    onResponse?: (response: Response) => void;
    onStep?: (step: UploadStep) => void;
    /**
     * Tests only: sizes and waits. Without `singlePartMaxBytes` every archive goes up in parts,
     * however small: that is the path Vortex uses, so the one known to work against the real API.
     */
    singlePartMaxBytes?: number;
    maxBytes?: number;
    pollIntervalMs?: number;
    pollAttempts?: number;
    retryDelayMs?: number;
}

/** The collection a new revision was meant for is not on Nexus Mods (any more), or is not this account's. */
export class CollectionGone extends AppError {
    constructor() {
        super('NOT_FOUND', 'This collection is no longer on Nexus Mods.');
    }
}

// ───────────────────────────── what comes back ─────────────────────────────

/** An id that goes into a request path: letters, digits, dashes. */
const pathId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const idText = z.union([z.string(), z.number().int().nonnegative()]).transform(String).pipe(pathId);

const uploadSchema = z.object({ data: z.object({ id: pathId, state: z.string() }) });
const singleUploadSchema = z.object({ data: z.object({ id: pathId, state: z.string(), presigned_url: z.string().min(1) }) });
const multipartUploadSchema = z.object({
    data: z.object({
        id: pathId,
        state: z.string(),
        part_size_bytes: z.number().int().positive(),
        part_presigned_urls: z.array(z.string().min(1)).min(1).max(10_000),
        complete_presigned_url: z.string().min(1),
    }),
});
const createdCollectionSchema = z.object({
    data: z.object({ id: idText, slug: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/), revision_number: z.number().int().positive(), revision_status: z.string().max(40) }),
});
const createdRevisionSchema = z.object({
    data: z.object({ collection_id: idText, revision_number: z.number().int().positive(), revision_status: z.string().max(40) }),
});

/** RFC 9457 problem details, with the list of fields a validation refused. */
const problemSchema = z.object({
    title: z.string().nullish().catch(null),
    detail: z.string().nullish().catch(null),
    errors: z
        .array(z.object({ detail: z.string().nullish().catch(null), pointer: z.string().nullish().catch(null) }))
        .nullish()
        .catch(null),
});

/** Someone else's words: one line, bounded. */
const said = (text: string | null | undefined, max = 300): string => plainLine(text ?? '').slice(0, max);

/** What Nexus says about a refused request ("Name is too long (/collection_data/…/name: …)"), or '' when it says nothing readable. */
async function serverMessage(response: Response): Promise<string> {
    let body: unknown;
    try {
        body = JSON.parse((await response.text()).slice(0, 100_000));
    } catch {
        return '';
    }
    const problem = problemSchema.safeParse(body);
    if (!problem.success) return '';
    const fields = (problem.data.errors ?? [])
        .slice(0, 5)
        .map((item) => [said(item.pointer, 120), said(item.detail, 200)].filter(Boolean).join(': '))
        .filter(Boolean);
    const main = said(problem.data.detail) || said(problem.data.title);
    return [main, fields.length > 0 ? `(${fields.join('; ')})` : ''].filter(Boolean).join(' ');
}

const withServer = (text: string, server: string): string => (server ? `${text} Nexus Mods says: ${server}` : text);

/** The error for a request Nexus refused. `what` names the step ("upload the collection"). */
async function refusal(response: Response, what: string): Promise<AppError> {
    const server = await serverMessage(response);
    switch (response.status) {
        case 401:
            return new AppError('NEXUS_KEY_INVALID', withServer('Nexus Mods rejected the API key. Check it in Settings.', server));
        case 403:
            return new AppError('FORBIDDEN', withServer(`Nexus Mods did not allow this account to ${what}.`, server));
        case 404:
            return new AppError('NOT_FOUND', withServer(`Nexus Mods could not find what was needed to ${what}.`, server));
        case 422:
            return new AppError('NEXUS_ERROR', withServer(`Nexus Mods did not accept the request to ${what}.`, server));
        case 429:
            return new AppError('NEXUS_RATE_LIMITED', 'Nexus Mods request limit reached. Try again later.');
        default:
            return new AppError('NEXUS_ERROR', withServer(`Nexus Mods returned an error (HTTP ${response.status}) when asked to ${what}.`, server));
    }
}

// ───────────────────────────── requests ─────────────────────────────

const cancelled = (): AppError => new AppError('CANCELLED', 'Publishing cancelled');

function throwIfCancelled(signal: AbortSignal | undefined): void {
    if (signal?.aborted) throw cancelled();
}

/** Waits, or rejects CANCELLED the moment the signal fires. */
function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(cancelled());
        const onAbort = (): void => {
            clearTimeout(timer);
            reject(cancelled());
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        signal?.addEventListener('abort', onAbort, { once: true });
    });
}

const timeLimit = (ms: number, signal: AbortSignal | undefined): AbortSignal => (signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms));

/** A request that got no answer: cancelled by the user, refused before it was sent, or the connection failed. */
function noAnswer(error: unknown, signal: AbortSignal | undefined): AppError {
    if (signal?.aborted) return cancelled();
    // An error that already says what is wrong (the proxy from the options is not in place, so nothing was sent).
    if (error instanceof AppError) return error;
    return new AppError('NETWORK', 'Could not reach Nexus Mods. Check your connection.', { cause: error });
}

/** An error after which a step that is safe to repeat is sent again: no answer, or the server failing. */
const transient = (error: unknown): boolean => error instanceof AppError && (error.code === 'NETWORK' || (error.code === 'NEXUS_ERROR' && /\(HTTP 5\d\d\)/.test(error.message)));

interface ApiCall {
    method: 'GET' | 'POST';
    path: string;
    body?: unknown;
    what: string;
    timeoutMs?: number;
    /** False for the request that must be seen through whatever the user does meanwhile. */
    cancellable?: boolean;
}

/** One request to the API with the user's key. Returns the response whatever its status. */
async function api(fetchImpl: FetchLike, options: PublishOptions, call: ApiCall): Promise<Response> {
    const signal = call.cancellable === false ? undefined : options.signal;
    throwIfCancelled(signal);
    let response: Response;
    try {
        response = await fetchImpl(`${NEXUS_V3_URL}${call.path}`, {
            method: call.method,
            headers: { ...nexusHeaders(options.appVersion), apikey: options.apiKey, ...(call.body === undefined ? {} : { 'content-type': 'application/json' }) },
            ...(call.body === undefined ? {} : { body: JSON.stringify(call.body) }),
            redirect: 'error',
            signal: timeLimit(call.timeoutMs ?? API_TIMEOUT_MS, signal),
        });
    } catch (error) {
        throw noAnswer(error, signal);
    }
    options.onResponse?.(response);
    return response;
}

/** A request whose answer must be the JSON `schema` describes. */
async function apiJson<S extends z.ZodType>(fetchImpl: FetchLike, options: PublishOptions, call: ApiCall, schema: S): Promise<z.output<S>> {
    const response = await api(fetchImpl, options, call);
    if (!response.ok) throw await refusal(response, call.what);
    let json: unknown;
    try {
        json = await response.json();
    } catch {
        throw new AppError('NEXUS_ERROR', 'Nexus Mods sent an unreadable response.');
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new AppError('NEXUS_ERROR', 'Nexus Mods sent an unexpected response.');
    return parsed.data;
}

/** A storage link from an upload session: https only, and never shown or logged (it carries a signature). */
function storageUrl(raw: string): string {
    let url: URL;
    try {
        url = new URL(raw);
    } catch {
        throw new AppError('NEXUS_ERROR', 'Nexus Mods sent an unusable upload link.');
    }
    if (url.protocol !== 'https:' || url.username || url.password) throw new AppError('NEXUS_ERROR', 'Nexus Mods sent an unusable upload link.');
    return url.href;
}

/** Tries `task` up to SAFE_TRIES times, waiting between tries, while it fails for a passing reason. */
async function retrying<T>(options: PublishOptions, task: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
        try {
            return await task();
        } catch (error) {
            if (attempt >= SAFE_TRIES || !transient(error)) throw error;
            await sleep(options.retryDelayMs ?? RETRY_DELAY_MS, options.signal);
        }
    }
}

/**
 * Sends bytes to a storage link. Only the headers the link is signed over go with them: never the
 * API key or anything else about the app. The same bytes to the same link again are accepted, so
 * a dropped transfer is tried again.
 */
async function sendToStorage(fetchImpl: FetchLike, options: PublishOptions, method: 'PUT' | 'POST', url: string, body: Uint8Array | string, headers: Record<string, string>): Promise<Response> {
    return retrying(options, async () => {
        throwIfCancelled(options.signal);
        let response: Response;
        try {
            response = await fetchImpl(url, { method, headers, body: body as RequestInit['body'], redirect: 'error', signal: timeLimit(TRANSFER_TIMEOUT_MS, options.signal) });
        } catch (error) {
            throw noAnswer(error, options.signal);
        }
        if (!response.ok) {
            await response.body?.cancel().catch(() => undefined);
            if (response.status === 403) throw new AppError('NEXUS_ERROR', 'The upload was refused by Nexus Mods’ storage (HTTP 403): the upload link has expired or does not match the file. Try again.');
            throw new AppError('NEXUS_ERROR', `The upload to Nexus Mods’ storage failed (HTTP ${response.status}).`);
        }
        return response;
    });
}

/** The headers an upload link is signed over, for a file of that name (the API's upload guide; Vortex sends the same). */
function transferHeaders(fileName: string): Record<string, string> {
    return { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${fileName}"` };
}

// ───────────────────────────── upload ─────────────────────────────

async function uploadSinglePart(fetchImpl: FetchLike, options: PublishOptions, archivePath: string, fileName: string, sizeBytes: number): Promise<string> {
    const bytes = await readFile(archivePath);
    const digest = createHash('md5').update(bytes).digest();
    const created = await apiJson(fetchImpl, options, { method: 'POST', path: '/uploads', body: { size_bytes: sizeBytes, filename: fileName, md5: digest.toString('hex') }, what: 'upload the collection' }, singleUploadSchema);
    options.onStep?.({ step: 'upload', sentBytes: 0, totalBytes: sizeBytes });
    // The link is bound to this one file: its MD5 goes along base64-encoded, as the signature expects.
    await sendToStorage(fetchImpl, options, 'PUT', storageUrl(created.data.presigned_url), bytes, { ...transferHeaders(fileName), 'content-md5': digest.toString('base64') });
    options.onStep?.({ step: 'upload', sentBytes: sizeBytes, totalBytes: sizeBytes });
    return created.data.id;
}

/** An ETag as storage returned it, checked before it goes into the XML that completes the upload. */
function partTag(response: Response, part: number): string {
    const etag = response.headers.get('etag')?.trim() ?? '';
    if (!/^(W\/)?"?[A-Za-z0-9+/=_-]{1,200}"?$/.test(etag)) throw new AppError('NEXUS_ERROR', `Nexus Mods’ storage did not confirm part ${part} of the upload.`);
    return etag;
}

/** The Amazon S3 multipart protocol the API's sessions follow: each part to its own link, then the list of their ETags. */
async function uploadMultipart(fetchImpl: FetchLike, options: PublishOptions, archivePath: string, fileName: string, sizeBytes: number): Promise<string> {
    const created = await apiJson(fetchImpl, options, { method: 'POST', path: '/uploads/multipart', body: { size_bytes: sizeBytes, filename: fileName }, what: 'upload the collection' }, multipartUploadSchema);
    const { part_size_bytes: partSize, part_presigned_urls: partUrls, complete_presigned_url: completeUrl } = created.data;
    if (Math.ceil(sizeBytes / partSize) !== partUrls.length) throw new AppError('NEXUS_ERROR', 'Nexus Mods sent an upload plan that does not fit the file.');
    const tags: string[] = [];
    const file = await open(archivePath, 'r');
    try {
        for (const [index, url] of partUrls.entries()) {
            const start = index * partSize;
            const length = Math.min(partSize, sizeBytes - start);
            const part = Buffer.alloc(length);
            const { bytesRead } = await file.read(part, 0, length, start);
            if (bytesRead !== length) throw new AppError('IO', 'The collection archive changed while it was being uploaded.');
            options.onStep?.({ step: 'upload', sentBytes: start, totalBytes: sizeBytes });
            const response = await sendToStorage(fetchImpl, options, 'PUT', storageUrl(url), part, transferHeaders(fileName));
            await response.body?.cancel().catch(() => undefined);
            tags.push(partTag(response, index + 1));
        }
    } finally {
        await file.close().catch(() => undefined);
    }
    options.onStep?.({ step: 'upload', sentBytes: sizeBytes, totalBytes: sizeBytes });
    const xml = `<CompleteMultipartUpload>\n${tags.map((etag, i) => `  <Part>\n    <PartNumber>${i + 1}</PartNumber>\n    <ETag>${etag}</ETag>\n  </Part>`).join('\n')}\n</CompleteMultipartUpload>`;
    const completed = await sendToStorage(fetchImpl, options, 'POST', storageUrl(completeUrl), xml, { 'content-type': 'application/xml' });
    // Storage answers 200 before it has put the parts together: a failure after that arrives as an <Error> document.
    if ((await completed.text().catch(() => '')).includes('<Error>')) throw new AppError('NEXUS_ERROR', 'Nexus Mods’ storage could not put the uploaded parts together. Try again.');
    return created.data.id;
}

async function uploadState(fetchImpl: FetchLike, options: PublishOptions, uploadId: string): Promise<string> {
    return (await apiJson(fetchImpl, options, { method: 'GET', path: `/uploads/${uploadId}`, what: 'check the upload' }, uploadSchema)).data.state;
}

/**
 * Closes the upload session. When the answer is lost the session may be closed all the same: its
 * state is looked at before closing is tried again.
 */
async function finalise(fetchImpl: FetchLike, options: PublishOptions, uploadId: string): Promise<void> {
    for (let attempt = 1; ; attempt++) {
        try {
            await apiJson(fetchImpl, options, { method: 'POST', path: `/uploads/${uploadId}/finalise`, what: 'finish the upload' }, uploadSchema);
            return;
        } catch (error) {
            if (attempt >= SAFE_TRIES || !transient(error)) throw error;
            await sleep(options.retryDelayMs ?? RETRY_DELAY_MS, options.signal);
            if ((await uploadState(fetchImpl, options, uploadId).catch(() => null)) === 'available') return;
        }
    }
}

/**
 * Uploads the archive and waits until Nexus Mods has it ready. Returns the upload's id, which one
 * collection or revision can then be created from. Nothing public exists yet when this returns; an
 * upload that is never used is dropped by Nexus Mods.
 */
export async function uploadBundle(fetchImpl: FetchLike, options: PublishOptions, archivePath: string, fileName: string): Promise<string> {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(fileName)) throw new AppError('INVALID_ARGS', 'Invalid upload file name');
    const sizeBytes = (await stat(archivePath)).size;
    const maxBytes = options.maxBytes ?? MAX_BUNDLE_BYTES;
    if (sizeBytes <= 0) throw new AppError('INVALID_ARGS', 'The collection archive is empty.');
    if (sizeBytes > maxBytes) throw new AppError('INVALID_ARGS', `The collection archive is too large to upload (${Math.ceil(sizeBytes / 1024 ** 2)} MB, the most is ${Math.floor(maxBytes / 1024 ** 2)} MB).`);
    throwIfCancelled(options.signal);
    const single = options.singlePartMaxBytes !== undefined && sizeBytes <= options.singlePartMaxBytes;
    const uploadId = single ? await uploadSinglePart(fetchImpl, options, archivePath, fileName, sizeBytes) : await uploadMultipart(fetchImpl, options, archivePath, fileName, sizeBytes);

    options.onStep?.({ step: 'finalise' });
    await finalise(fetchImpl, options, uploadId);

    options.onStep?.({ step: 'waiting' });
    const attempts = options.pollAttempts ?? POLL_ATTEMPTS;
    for (let attempt = 0; attempt < attempts; attempt++) {
        if ((await retrying(options, () => uploadState(fetchImpl, options, uploadId))) === 'available') return uploadId;
        await sleep(options.pollIntervalMs ?? POLL_INTERVAL_MS, options.signal);
    }
    throw new AppError('NEXUS_ERROR', 'Nexus Mods did not finish checking the upload in time. Try again in a few minutes.');
}

// ───────────────────────────── the draft ─────────────────────────────

const UNSURE = 'so the app cannot tell whether the draft was created. Look at My Collections on nexusmods.com before you publish again.';

/**
 * Creates the draft: a new collection, or a new revision of `collectionId`. Sent once and never
 * again, whatever happens: a second request could create a second collection. It is not stopped
 * by a cancel either, so the app always learns what Nexus Mods made of it.
 * Throws CollectionGone when the collection of a new revision is not there.
 */
export async function createDraft(fetchImpl: FetchLike, options: PublishOptions, request: DraftRequest): Promise<DraftResult> {
    const fresh = request.collectionId === null;
    const what = fresh ? 'create the collection' : 'add a revision to the collection';
    const path = fresh ? '/collections' : `/collections/${pathId.parse(request.collectionId)}/revisions`;
    let response: Response;
    try {
        response = await api(fetchImpl, options, { method: 'POST', path, body: { upload_id: request.uploadId, collection_data: request.payload }, what, timeoutMs: CREATE_TIMEOUT_MS, cancellable: false });
    } catch (error) {
        if (error instanceof AppError && error.code !== 'NETWORK') throw error;
        throw new AppError('NETWORK', `The connection to Nexus Mods was lost while it was creating the draft, ${UNSURE}`, { cause: error });
    }
    if (!fresh && response.status === 404) {
        await response.body?.cancel().catch(() => undefined);
        throw new CollectionGone();
    }
    if (response.status >= 500) {
        await response.body?.cancel().catch(() => undefined);
        throw new AppError('NEXUS_ERROR', `Nexus Mods failed while it was creating the draft (HTTP ${response.status}), ${UNSURE}`);
    }
    if (!response.ok) throw await refusal(response, what);
    let json: unknown;
    try {
        json = await response.json();
    } catch {
        json = null;
    }
    const unreadable = (): AppError => new AppError('NEXUS_ERROR', 'Nexus Mods created the draft but its answer could not be read. Look at My Collections on nexusmods.com before you publish again.');
    if (fresh) {
        const parsed = createdCollectionSchema.safeParse(json);
        if (!parsed.success) throw unreadable();
        return { collectionId: parsed.data.data.id, slug: parsed.data.data.slug, revisionNumber: parsed.data.data.revision_number, revisionStatus: parsed.data.data.revision_status };
    }
    const parsed = createdRevisionSchema.safeParse(json);
    if (!parsed.success) throw unreadable();
    return { collectionId: parsed.data.data.collection_id, slug: null, revisionNumber: parsed.data.data.revision_number, revisionStatus: parsed.data.data.revision_status };
}
