/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/nexus/nxm.ts
* 
* Parses nxm:// links and keeps an in-memory store of their secret download keys.
* 
* nxm:// link parsing and the in-memory store of their secret download keys. A link is for one
* file of a mod (with a key that expires) or for a collection (no key: what it names is public).
* 
*/
import { randomBytes } from 'node:crypto';
import type { ModloaderKind, NxmRequest } from '@shared/types';
import { positiveId } from '../base/values';

export interface ParsedNxm {
    gameSlug: string;
    modId: number;
    fileId: number;
    key: string;
    /** Unix seconds. */
    expires: number;
}

export type NxmParseResult = { ok: true; value: ParsedNxm } | { ok: false; reason: string };

/** A link to a collection: `nxm://<game>/collections/<slug>/revisions/<number|latest>`. */
export interface ParsedNxmCollection {
    gameSlug: string;
    slug: string;
    /** Null for the newest published revision. */
    revision: number | null;
}

/** Any link the app takes: a mod file's or a collection's. */
export type NxmLinkResult = { ok: true; kind: 'file'; value: ParsedNxm } | { ok: true; kind: 'collection'; value: ParsedNxmCollection } | { ok: false; reason: string };

export const GAME_SLUG = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const PATH = /^\/mods\/(\d{1,10})\/files\/(\d{1,10})\/?$/;
const KEY = /^[A-Za-z0-9_\-+/=.]{1,256}$/;
/** A collection's slug is letters and digits (the older links with a numeric id in its place are not taken). */
export const COLLECTION_SLUG = /^(?=\w*[a-z_])\w{1,40}$/i;
const COLLECTION_PATH = /^\/collections\/(\w{1,40})\/revisions\/(\d{1,6}|latest)\/?$/i;
/** How long a collection link waits for the user: it has no expiry of its own. */
const COLLECTION_LINK_SECONDS = 24 * 60 * 60;

/** Ids come only from the path; query parameters other than key/expires are ignored. */
export function parseNxmUrl(raw: string, nowMs: number = Date.now()): NxmParseResult {
    if (typeof raw !== 'string' || raw.length > 2048) return { ok: false, reason: 'not a string or too long' };
    let url: URL;
    try {
        url = new URL(raw.trim());
    } catch {
        return { ok: false, reason: 'not a URL' };
    }
    if (url.protocol !== 'nxm:') return { ok: false, reason: 'wrong scheme' };
    if (url.username || url.password || url.port) return { ok: false, reason: 'unexpected credentials or port' };
    const gameSlug = url.hostname.toLowerCase();
    if (!GAME_SLUG.test(gameSlug)) return { ok: false, reason: 'invalid game slug' };
    const match = PATH.exec(url.pathname);
    if (!match) return { ok: false, reason: 'not a mod file link' };
    const modId = positiveId(match[1]);
    const fileId = positiveId(match[2]);
    if (modId === null || fileId === null) return { ok: false, reason: 'invalid ids' };

    const keys = url.searchParams.getAll('key');
    const expiresValues = url.searchParams.getAll('expires');
    if (keys.length !== 1 || expiresValues.length !== 1) return { ok: false, reason: 'key/expires missing or repeated' };
    const key = keys[0] ?? '';
    const expiresRaw = expiresValues[0] ?? '';
    if (!KEY.test(key)) return { ok: false, reason: 'invalid key' };
    if (!/^\d{1,12}$/.test(expiresRaw)) return { ok: false, reason: 'invalid expires' };
    const expires = Number(expiresRaw);
    if (expires * 1000 <= nowMs) return { ok: false, reason: 'expired' };
    return { ok: true, value: { gameSlug, modId, fileId, key, expires } };
}

/** A collection link: only the path counts, and it carries no key (query parameters are ignored). */
export function parseNxmCollectionUrl(raw: string): { ok: true; value: ParsedNxmCollection } | { ok: false; reason: string } {
    if (typeof raw !== 'string' || raw.length > 2048) return { ok: false, reason: 'not a string or too long' };
    let url: URL;
    try {
        url = new URL(raw.trim());
    } catch {
        return { ok: false, reason: 'not a URL' };
    }
    if (url.protocol !== 'nxm:') return { ok: false, reason: 'wrong scheme' };
    if (url.username || url.password || url.port) return { ok: false, reason: 'unexpected credentials or port' };
    const gameSlug = url.hostname.toLowerCase();
    if (!GAME_SLUG.test(gameSlug)) return { ok: false, reason: 'invalid game slug' };
    const match = COLLECTION_PATH.exec(url.pathname);
    if (!match) return { ok: false, reason: 'not a collection link' };
    const slug = match[1] ?? '';
    if (!COLLECTION_SLUG.test(slug)) return { ok: false, reason: 'invalid collection slug' };
    const revision = match[2]?.toLowerCase() === 'latest' ? null : positiveId(match[2]);
    if (revision === null && match[2]?.toLowerCase() !== 'latest') return { ok: false, reason: 'invalid revision' };
    return { ok: true, value: { gameSlug, slug, revision } };
}

/** Reads any link the app takes. A link that is neither a mod file's nor a collection's is refused with the reason. */
export function parseNxmLink(raw: string, nowMs: number = Date.now()): NxmLinkResult {
    const file = parseNxmUrl(raw, nowMs);
    if (file.ok) return { ok: true, kind: 'file', value: file.value };
    if (file.reason !== 'not a mod file link') return file;
    const collection = parseNxmCollectionUrl(raw);
    return collection.ok ? { ok: true, kind: 'collection', value: collection.value } : { ok: false, reason: file.reason };
}

interface StoredNxm {
    request: NxmRequest;
    key: string;
    expires: number;
    /** A download with the key is running: the link is not listed, so nothing asks about it meanwhile. */
    busy: boolean;
}

const MAX_PENDING = 25;

export class NxmStore {
    private readonly items = new Map<string, StoredNxm>();

    constructor(private readonly now: () => number = Date.now) {}

    private purge(): void {
        const now = this.now();
        for (const [token, item] of this.items) if (item.expires * 1000 <= now) this.items.delete(token);
    }

    /**
     * Stores a parsed link. A link for a file that already has one (the button on the site was
     * clicked again) takes that one's place under the same token: whoever was told about the first
     * holds a token that still works, now with the newer key, and is not asked a second time.
     * Returns the request to announce, or null while that file's download is running: there is
     * nothing to ask then, and a second download of it must not start (the newer key is kept for a
     * retry should the running one fail).
     */
    add(parsed: ParsedNxm, gameId: string | null, modloaderKind: ModloaderKind | null = null, gameConfig = false): NxmRequest | null {
        this.purge();
        for (const item of this.items.values()) {
            const r = item.request;
            if (r.collection || r.gameSlug !== parsed.gameSlug || r.modId !== parsed.modId || r.fileId !== parsed.fileId) continue;
            if (parsed.expires >= item.expires) {
                item.key = parsed.key;
                item.expires = parsed.expires;
            }
            if (item.busy) return null;
            item.request = { ...r, gameId, modloaderKind, receivedAt: new Date(this.now()).toISOString() };
            if (gameConfig) item.request.gameConfig = true;
            else delete item.request.gameConfig;
            return { ...item.request };
        }
        while (this.items.size >= MAX_PENDING) {
            // The oldest that is not being downloaded: a running download keeps its link for a retry.
            const oldest = [...this.items].find(([, item]) => !item.busy)?.[0] ?? this.items.keys().next().value;
            if (oldest === undefined) break;
            this.items.delete(oldest);
        }
        const request: NxmRequest = {
            token: randomBytes(16).toString('hex'),
            gameSlug: parsed.gameSlug,
            modId: parsed.modId,
            fileId: parsed.fileId,
            gameId,
            modloaderKind,
            ...(gameConfig ? { gameConfig: true } : {}),
            receivedAt: new Date(this.now()).toISOString(),
        };
        this.items.set(request.token, { request, key: parsed.key, expires: parsed.expires, busy: false });
        return { ...request };
    }

    /**
     * Stores a collection link. The same collection and revision again keeps its token, so the user
     * is asked once. It has no key: `grant` gives nothing for it.
     */
    addCollection(parsed: ParsedNxmCollection, gameId: string | null): NxmRequest {
        this.purge();
        const receivedAt = new Date(this.now()).toISOString();
        const expires = Math.floor(this.now() / 1000) + COLLECTION_LINK_SECONDS;
        for (const item of this.items.values()) {
            const c = item.request.collection;
            if (!c || item.request.gameSlug !== parsed.gameSlug || c.slug !== parsed.slug || c.revision !== parsed.revision) continue;
            item.request = { ...item.request, gameId, receivedAt };
            item.expires = expires;
            return { ...item.request };
        }
        while (this.items.size >= MAX_PENDING) {
            const oldest = [...this.items].find(([, item]) => !item.busy)?.[0] ?? this.items.keys().next().value;
            if (oldest === undefined) break;
            this.items.delete(oldest);
        }
        const request: NxmRequest = {
            token: randomBytes(16).toString('hex'),
            gameSlug: parsed.gameSlug,
            modId: 0,
            fileId: 0,
            gameId,
            modloaderKind: null,
            collection: { slug: parsed.slug, revision: parsed.revision },
            receivedAt,
        };
        this.items.set(request.token, { request, key: '', expires, busy: false });
        return { ...request };
    }

    /** The links waiting for the user's decision: not the ones being downloaded. */
    pending(): NxmRequest[] {
        this.purge();
        return [...this.items.values()].filter((item) => !item.busy).map((item) => ({ ...item.request }));
    }

    /** The user does not want the link, or its download succeeded. */
    dismiss(token: string): void {
        this.items.delete(token);
    }

    /** The link's key. Looking does not use the link up: it stays until `dismiss`, `refuse` or its expiry. */
    grant(token: string): ParsedNxm | null {
        this.purge();
        const item = this.items.get(token);
        if (!item || item.request.collection) return null;
        const { gameSlug, modId, fileId } = item.request;
        return { gameSlug, modId, fileId, key: item.key, expires: item.expires };
    }

    /** A download with the link's key begins: the link leaves `pending` until `fail` puts it back. */
    start(token: string): void {
        const item = this.items.get(token);
        if (item) item.busy = true;
    }

    /** The download failed: the link is listed again. Returns its request, or null when it is gone (expired, refused or dismissed meanwhile). */
    fail(token: string): NxmRequest | null {
        this.purge();
        const item = this.items.get(token);
        if (!item) return null;
        item.busy = false;
        return { ...item.request };
    }

    /** Nexus did not accept this key: no link with it is of any use. */
    refuse(key: string): void {
        if (!key) return;
        for (const [token, item] of this.items) if (item.key === key) this.items.delete(token);
    }
}
