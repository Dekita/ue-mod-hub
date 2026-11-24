/** nxm:// link parsing and the in-memory store of their secret download keys. */
import { randomBytes } from 'node:crypto';
import type { ModloaderKind, NxmRequest } from '@shared/types';

export interface ParsedNxm {
    gameSlug: string;
    modId: number;
    fileId: number;
    key: string;
    /** Unix seconds. */
    expires: number;
}

export type NxmParseResult = { ok: true; value: ParsedNxm } | { ok: false; reason: string };

export const GAME_SLUG = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const PATH = /^\/mods\/(\d{1,10})\/files\/(\d{1,10})\/?$/;
const KEY = /^[A-Za-z0-9_\-+/=.]{1,256}$/;
const MAX_ID = 2_147_483_647;

function positiveId(raw: string | undefined): number | null {
    if (!raw) return null;
    const value = Number(raw);
    return Number.isSafeInteger(value) && value > 0 && value <= MAX_ID ? value : null;
}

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

interface StoredNxm {
    request: NxmRequest;
    key: string;
    expires: number;
}

const MAX_PENDING = 25;

export class NxmStore {
    private readonly items = new Map<string, StoredNxm>();

    constructor(private readonly now: () => number = Date.now) {}

    private purge(): void {
        const now = this.now();
        for (const [token, item] of this.items) if (item.expires * 1000 <= now) this.items.delete(token);
    }

    /** Stores a parsed link; a newer link for the same file replaces an older one. */
    add(parsed: ParsedNxm, gameId: string | null, modloaderKind: ModloaderKind | null = null): NxmRequest {
        this.purge();
        for (const [token, item] of this.items) {
            const r = item.request;
            if (r.gameSlug === parsed.gameSlug && r.modId === parsed.modId && r.fileId === parsed.fileId) this.items.delete(token);
        }
        while (this.items.size >= MAX_PENDING) {
            const oldest = this.items.keys().next().value;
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
            receivedAt: new Date(this.now()).toISOString(),
        };
        this.items.set(request.token, { request, key: parsed.key, expires: parsed.expires });
        return request;
    }

    pending(): NxmRequest[] {
        this.purge();
        return [...this.items.values()].map((item) => ({ ...item.request }));
    }

    dismiss(token: string): void {
        this.items.delete(token);
    }

    /** Single use: the entry is removed whether or not the caller's download succeeds. */
    take(token: string): ParsedNxm | null {
        this.purge();
        const item = this.items.get(token);
        if (!item) return null;
        this.items.delete(token);
        const { gameSlug, modId, fileId } = item.request;
        return { gameSlug, modId, fileId, key: item.key, expires: item.expires };
    }
}
