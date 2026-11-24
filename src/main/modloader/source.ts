/**
 * Where a loader release comes from: walks a spec's `sources` in order and returns the first usable one.
 * Only looks things up (GitHub API, Nexus file list); the download itself happens in install.ts.
 */
import { z } from 'zod';
import { AppError } from '@shared/errors';
import type { ModloaderKind, ModloaderSource, ModloaderSpec, NexusFile, NexusState } from '@shared/types';
import type { DownloadService, NexusService } from '../core';

export const LOADER_LABELS: Record<ModloaderKind, string> = { ue4ss: 'UE4SS', dna: 'DNA:UE' };

/** A Nexus file to download (the URL is fetched only when the archive is not cached). */
export interface NexusFileRef {
    game: string;
    modId: number;
    fileId: number;
    /** Secret of a "Mod manager download" link, for accounts without Premium. */
    nxm?: { key: string; expires: number };
}

export interface ResolvedSource {
    from: ModloaderSource['type'];
    /** https download URL (github, url). */
    url?: string;
    /** Nexus file (nexus). */
    nexus?: NexusFileRef;
    /** Version label recorded at install time. */
    version: string;
    /** Cache file name (unique per release), already safe for the file system. */
    fileName: string;
}

/** An nxm:// link the user clicked, already taken from the Nexus service. */
export interface NxmGrant {
    gameSlug: string;
    modId: number;
    fileId: number;
    key: string;
    expires: number;
}

export interface SourceDeps {
    downloads: Pick<DownloadService, 'text'>;
    nexus: Pick<NexusService, 'state' | 'getFiles'>;
}

export interface ResolveOptions {
    signal?: AbortSignal;
    nxm?: NxmGrant | null;
    /** Progress lines for the job log (why a source was skipped). */
    log?: (text: string, level?: 'info' | 'warn') => void;
}

const releaseSchema = z.object({
    tag_name: z.string(),
    assets: z.array(z.object({ name: z.string(), browser_download_url: z.string() })),
});

export function requireHttps(url: string, what: string): URL {
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        throw new AppError('INVALID_ARGS', `${what} is not a valid link`);
    }
    if (parsed.protocol !== 'https:') throw new AppError('FORBIDDEN', `${what} must be an https link`);
    return parsed;
}

export function safeName(name: string, fallback: string): string {
    const cleaned = name
        .replace(/[^\w.\-]+/g, '_')
        .replace(/^\.+/, '')
        .slice(0, 150);
    return cleaned || fallback;
}

export function safeFileName(url: URL, fallback: string): string {
    let last = url.pathname.split('/').pop() ?? '';
    try {
        last = decodeURIComponent(last);
    } catch {
        // keep it encoded
    }
    return safeName(last, fallback);
}

export function nexusPageUrl(source: Extract<ModloaderSource, { type: 'nexus' }>): string {
    return `https://www.nexusmods.com/${source.game}/mods/${source.modId}?tab=files`;
}

const canDownloadDirectly = (state: NexusState): boolean => state.hasKey && state.account?.isPremium === true;

/**
 * What the UI needs to know up front, without network calls: whether every source before (and
 * including) the first Nexus one is unusable for this account, and the Nexus page to send the user to.
 */
export function sourceHints(spec: ModloaderSpec, state: NexusState): { needsNexusLink: boolean; nexusUrl: string | null } {
    const firstNexus = spec.sources.find((s): s is Extract<ModloaderSource, { type: 'nexus' }> => s.type === 'nexus');
    const nexusUrl = firstNexus ? nexusPageUrl(firstNexus) : null;
    for (const source of spec.sources) {
        if (source.type !== 'nexus') return { needsNexusLink: false, nexusUrl };
        if (canDownloadDirectly(state)) return { needsNexusLink: false, nexusUrl };
    }
    return { needsNexusLink: firstNexus !== undefined, nexusUrl };
}

/** True when an nxm link is for this Nexus source (same page). */
export function nxmMatches(source: ModloaderSource, nxm: Pick<NxmGrant, 'gameSlug' | 'modId'>): boolean {
    return source.type === 'nexus' && source.game.toLowerCase() === nxm.gameSlug.toLowerCase() && source.modId === nxm.modId;
}

const isRateLimit = (error: AppError): boolean => /HTTP (403|429)\b/.test(error.message);

async function fromGithub(kind: ModloaderKind, source: Extract<ModloaderSource, { type: 'github' }>, deps: SourceDeps, signal?: AbortSignal): Promise<ResolvedSource> {
    const api = `https://api.github.com/repos/${source.repo}/releases/${source.tag ? `tags/${encodeURIComponent(source.tag)}` : 'latest'}`;
    const label = `${source.repo}${source.tag ? ` ${source.tag}` : ''}`;
    let text: string;
    try {
        text = await deps.downloads.text(api, {
            signal,
            headers: { accept: 'application/vnd.github+json', 'user-agent': 'UE-Mod-Hub', 'x-github-api-version': '2022-11-28' },
            maxBytes: 2_000_000,
        });
    } catch (error) {
        const appError = AppError.from(error);
        if (appError.code === 'CANCELLED') throw appError;
        if (isRateLimit(appError)) {
            throw new AppError('NETWORK', `GitHub's download limit was reached while looking up ${label}. Wait an hour, or use another download source.`, {
                cause: error,
            });
        }
        throw new AppError('NETWORK', `Could not look up the ${label} release on GitHub: ${appError.message}`, { cause: error });
    }
    let release: z.infer<typeof releaseSchema>;
    try {
        release = releaseSchema.parse(JSON.parse(text));
    } catch (error) {
        throw new AppError('NETWORK', `GitHub returned an unexpected response for ${label}`, { cause: error });
    }
    const pattern = source.asset ? new RegExp(source.asset, 'i') : /\.zip$/i;
    const asset = release.assets.find((a) => pattern.test(a.name));
    if (!asset) throw new AppError('NOT_FOUND', `The ${label} release on GitHub has no file matching ${source.asset ?? '*.zip'}`);
    const url = requireHttps(asset.browser_download_url, `The ${LOADER_LABELS[kind]} download`);
    // A moving tag ("experimental-latest") says nothing about the build; the file name does.
    const moving = /latest|nightly/i.test(release.tag_name);
    const version = moving ? asset.name.replace(/\.(zip|7z|rar)$/i, '').replace(/^UE4SS_/i, '') : release.tag_name;
    return {
        from: 'github',
        url: url.toString(),
        version,
        fileName: safeName(`github-${release.tag_name}-${asset.name}`, `${kind}-github.zip`),
    };
}

function newestMainFile(files: NexusFile[]): NexusFile | undefined {
    const main = files.filter((f) => f.category === 'main');
    const time = (f: NexusFile) => (f.uploadedAt ? Date.parse(f.uploadedAt) || 0 : 0);
    return main.sort((a, b) => time(b) - time(a) || b.fileId - a.fileId)[0];
}

async function fromNexus(
    source: Extract<ModloaderSource, { type: 'nexus' }>,
    deps: SourceDeps,
    grant: NxmGrant | null,
): Promise<ResolvedSource> {
    const files = await deps.nexus.getFiles(source.game, source.modId);
    const wanted = grant?.fileId ?? source.fileId;
    const file = wanted !== undefined ? files.find((f) => f.fileId === wanted) : newestMainFile(files);
    if (!file) {
        throw new AppError('NOT_FOUND', wanted !== undefined ? `File ${wanted} is no longer on the Nexus Mods page` : 'The Nexus Mods page has no main file');
    }
    const ref: NexusFileRef = { game: source.game, modId: source.modId, fileId: file.fileId };
    if (grant) ref.nxm = { key: grant.key, expires: grant.expires };
    return {
        from: 'nexus',
        nexus: ref,
        version: file.version || file.name || `file ${file.fileId}`,
        fileName: safeName(`nexus-${file.fileId}-${file.fileName}`, `nexus-${file.fileId}.zip`),
    };
}

function fromUrl(kind: ModloaderKind, source: Extract<ModloaderSource, { type: 'url' }>): ResolvedSource {
    const url = requireHttps(source.url, `The ${LOADER_LABELS[kind]} download`);
    const name = safeFileName(url, `${kind}.zip`);
    return { from: 'url', url: url.toString(), version: source.version ?? name.replace(/\.(zip|7z|rar)$/i, ''), fileName: `url-${name}` };
}

/**
 * The first usable source of `spec`, in order. A source that fails (GitHub rate limit, missing asset,
 * Nexus without Premium and without a matching nxm link…) is skipped with a log line. When none works:
 * NEXUS_PREMIUM_REQUIRED if a Nexus source was skipped for lack of Premium, else the first error.
 */
export async function resolveSource(spec: ModloaderSpec, deps: SourceDeps, options: ResolveOptions = {}): Promise<ResolvedSource> {
    const label = LOADER_LABELS[spec.kind];
    const log = options.log ?? (() => undefined);
    if (spec.sources.length === 0) throw new AppError('UNSUPPORTED', `No download is configured for ${label}.`);
    let firstError: AppError | null = null;
    let premiumSkipped = false;

    for (const source of spec.sources) {
        if (options.signal?.aborted) throw new AppError('CANCELLED', 'Cancelled');
        try {
            if (source.type === 'github') return await fromGithub(spec.kind, source, deps, options.signal);
            if (source.type === 'url') return fromUrl(spec.kind, source);

            const grant = options.nxm && nxmMatches(source, options.nxm) ? options.nxm : null;
            const state = deps.nexus.state();
            if (!state.hasKey) {
                premiumSkipped = true;
                log(`Skipping Nexus Mods (${source.game}/${source.modId}): no Nexus Mods account is linked`, 'warn');
                continue;
            }
            if (!grant && !canDownloadDirectly(state)) {
                premiumSkipped = true;
                log(`Skipping Nexus Mods (${source.game}/${source.modId}): direct downloads need Nexus Premium`, 'warn');
                continue;
            }
            return await fromNexus(source, deps, grant);
        } catch (error) {
            const appError = AppError.from(error);
            if (appError.code === 'CANCELLED' || options.signal?.aborted) throw new AppError('CANCELLED', 'Cancelled');
            log(`${appError.message}${spec.sources.length > 1 ? '; trying the next download source' : ''}`, 'warn');
            firstError ??= appError;
        }
    }
    if (premiumSkipped) {
        const page = spec.sources.find((s): s is Extract<ModloaderSource, { type: 'nexus' }> => s.type === 'nexus');
        throw new AppError(
            'NEXUS_PREMIUM_REQUIRED',
            `${label} is downloaded from Nexus Mods, which needs Premium for direct downloads. Use the "Mod manager download" button on its Nexus page${page ? ` (${nexusPageUrl(page)})` : ''}.`,
        );
    }
    throw firstError ?? new AppError('NOT_FOUND', `No download of ${label} was found.`);
}
