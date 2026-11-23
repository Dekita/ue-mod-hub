/** Thin REST v1 client: headers, error mapping, rate-limit headers, response validation. No caching. */
import type { z } from 'zod';
import { AppError } from '@shared/errors';
import type { NexusRateLimits } from '@shared/types';
import type { FetchLike } from '../net/http';
import { rawDownloadLinksSchema, rawFilesSchema, rawModListSchema, rawModSchema, rawTrackedSchema, rawUserSchema } from './schemas';

export const NEXUS_API_BASE = 'https://api.nexusmods.com/v1';
export const APP_NAME = 'UE Mod Hub';

export type RawFeed = 'latest_added' | 'latest_updated' | 'trending';

export interface NexusClientOptions {
    appVersion: string;
    fetch?: FetchLike;
    timeoutMs?: number;
    onRateLimits?: (limits: NexusRateLimits) => void;
}

type RequestKind = 'default' | 'downloadLink' | 'nxmDownloadLink';

function header(response: Response, name: string): number | null {
    const raw = response.headers.get(name);
    if (raw === null || !/^\d{1,12}$/.test(raw.trim())) return null;
    return Number(raw.trim());
}

export function readRateLimits(response: Response): NexusRateLimits | null {
    const limits: NexusRateLimits = {
        dailyRemaining: header(response, 'x-rl-daily-remaining'),
        dailyLimit: header(response, 'x-rl-daily-limit'),
        hourlyRemaining: header(response, 'x-rl-hourly-remaining'),
        hourlyLimit: header(response, 'x-rl-hourly-limit'),
    };
    return Object.values(limits).some((value) => value !== null) ? limits : null;
}

export function errorForStatus(status: number, kind: RequestKind): AppError {
    if (status === 401) return new AppError('NEXUS_KEY_INVALID', 'Nexus Mods rejected the API key. Check it in Settings.');
    if (status === 403 && kind === 'downloadLink') {
        return new AppError(
            'NEXUS_PREMIUM_REQUIRED',
            'Direct downloads need Nexus Mods Premium. Use the "Mod manager download" button on the mod\'s Files page instead.',
        );
    }
    if (status === 403 && kind === 'nxmDownloadLink') {
        return new AppError('NEXUS_ERROR', 'This Nexus download link has expired or is invalid. Click "Mod manager download" on the site again.');
    }
    if (status === 404) return new AppError('NOT_FOUND', 'Not found on Nexus Mods.');
    if (status === 429) return new AppError('NEXUS_RATE_LIMITED', 'Nexus Mods request limit reached. Try again later.');
    return new AppError('NEXUS_ERROR', `Nexus Mods returned an error (HTTP ${status}).`);
}

const enc = encodeURIComponent;

export class NexusClient {
    private readonly fetchImpl: FetchLike;
    private readonly timeoutMs: number;
    private readonly headers: Record<string, string>;

    constructor(private readonly options: NexusClientOptions) {
        this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
        this.timeoutMs = options.timeoutMs ?? 20_000;
        this.headers = {
            accept: 'application/json',
            'application-name': APP_NAME,
            'application-version': options.appVersion,
            'user-agent': `${APP_NAME}/${options.appVersion} (${process.platform}; Node ${process.versions.node})`,
        };
    }

    private async get<S extends z.ZodType>(path: string, key: string, schema: S, kind: RequestKind = 'default'): Promise<z.output<S>> {
        let response: Response;
        try {
            response = await this.fetchImpl(`${NEXUS_API_BASE}${path}`, {
                method: 'GET',
                headers: { ...this.headers, apikey: key },
                redirect: 'error',
                signal: AbortSignal.timeout(this.timeoutMs),
            });
        } catch (error) {
            // Never include the URL: download_link paths carry nxm keys.
            throw new AppError('NETWORK', 'Could not reach Nexus Mods. Check your connection.', { cause: error });
        }
        const limits = readRateLimits(response);
        if (limits) this.options.onRateLimits?.(limits);
        if (!response.ok) {
            await response.body?.cancel().catch(() => undefined);
            throw errorForStatus(response.status, kind);
        }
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

    validate(key: string) {
        return this.get('/users/validate.json', key, rawUserSchema);
    }

    mod(key: string, slug: string, modId: number) {
        return this.get(`/games/${enc(slug)}/mods/${modId}.json`, key, rawModSchema);
    }

    files(key: string, slug: string, modId: number) {
        return this.get(`/games/${enc(slug)}/mods/${modId}/files.json`, key, rawFilesSchema);
    }

    feed(key: string, slug: string, feed: RawFeed) {
        return this.get(`/games/${enc(slug)}/mods/${feed}.json`, key, rawModListSchema);
    }

    tracked(key: string) {
        return this.get('/user/tracked_mods.json', key, rawTrackedSchema);
    }

    downloadLinks(key: string, slug: string, modId: number, fileId: number, nxm?: { key: string; expires: number }) {
        const path = `/games/${enc(slug)}/mods/${modId}/files/${fileId}/download_link.json`;
        if (!nxm) return this.get(path, key, rawDownloadLinksSchema, 'downloadLink');
        const query = new URLSearchParams({ key: nxm.key, expires: String(nxm.expires) });
        return this.get(`${path}?${query.toString()}`, key, rawDownloadLinksSchema, 'nxmDownloadLink');
    }
}
