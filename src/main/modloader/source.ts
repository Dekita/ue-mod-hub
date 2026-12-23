/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/modloader/source.ts
* 
* Finds where a loader release comes from by walking a spec's GitHub and Nexus sources in order.
* 
* Where a loader release comes from: walks a spec's `sources` in order and returns the first usable one.
* Only looks things up (GitHub API, Nexus file list); the download itself happens in install.ts.
* 
*/
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { AppError } from '@shared/errors';
import type { ModloaderKind, ModloaderSource, ModloaderSpec, NexusFile, NexusState } from '@shared/types';
import type { DownloadService, NexusService } from '../core';
import { ARCHIVE_FILE } from '../archive';
import { isWindowsReservedName } from '../base/file-names';
import { PatternError, safePattern } from '../games/catalog/safe-pattern';

export const LOADER_LABELS: Record<ModloaderKind, string> = { ue4ss: 'UE4SS', dna: 'DNA:UE' };

/** A Nexus file to download (the URL is fetched only when the archive is not cached). */
export interface NexusFileRef {
    game: string;
    modId: number;
    fileId: number;
    /** Secret of a "Mod manager download" link, for accounts without Premium. */
    nxm?: { key: string; expires: number };
}

/** The version in a release's file name: "UE4SS_v3.1.0-6.zip" → "v3.1.0-6", "DNA-1.2.0-StellarBlade.zip" → "1.2.0"; "local" when it has none. */
export function versionFromFileName(fileName: string): string {
    return /v?\d+(?:\.\d+)+(?:-\d[\w.]*)?/i.exec(fileName.replace(/\.(zip|7z|rar)$/i, ''))?.[0] ?? 'local';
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
    /** SHA-256 the downloaded archive must have (a url source that names one). */
    sha256?: string;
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
    /** Name used in messages (default: the loader's), e.g. a part's name. */
    label?: string;
    /** Progress lines for the job log (why a source was skipped). */
    log?: (text: string, level?: 'info' | 'warn') => void;
}

const releaseSchema = z.object({
    tag_name: z.string(),
    assets: z.array(z.object({ name: z.string(), browser_download_url: z.string() })),
});

/** How much of a release the config's file pattern is tried on: a repository is anyone's, like the pattern. */
const MAX_RELEASE_ASSETS = 300;
const MAX_ASSET_NAME = 255;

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
    if (!cleaned) return fallback;
    return isWindowsReservedName(cleaned) ? `_${cleaned}` : cleaned;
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

/**
 * True when an nxm link can be used for this Nexus source: the same page, and the file the source pins
 * when it pins one. A source without a file id takes whichever file of the page the link is for.
 */
export function nxmFits(source: ModloaderSource, nxm: Pick<NxmGrant, 'gameSlug' | 'modId' | 'fileId'>): boolean {
    return nxmMatches(source, nxm) && source.type === 'nexus' && (source.fileId === undefined || source.fileId === nxm.fileId);
}

/**
 * Which download of a loader an nxm link is for: 'core' (the loader) or a part's id; null when it fits
 * none. A download that pins the link's file comes before one that takes any file of the page, and the
 * loader before its parts.
 */
export function nxmPiece(spec: Pick<ModloaderSpec, 'sources' | 'parts'>, nxm: Pick<NxmGrant, 'gameSlug' | 'modId' | 'fileId'>): string | null {
    const pieces = [{ id: 'core', sources: spec.sources }, ...(spec.parts ?? []).map((part) => ({ id: part.id, sources: part.sources }))];
    const pinned = pieces.find((piece) => piece.sources.some((source) => source.type === 'nexus' && source.fileId !== undefined && nxmFits(source, nxm)));
    return (pinned ?? pieces.find((piece) => piece.sources.some((source) => nxmFits(source, nxm))))?.id ?? null;
}

const isRateLimit =(error: AppError): boolean => /HTTP (403|429)\b/.test(error.message);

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
    // The pattern is the config's: matched by the app's own matcher, never as a RegExp (see safe-pattern.ts).
    let pattern: { test(name: string): boolean };
    try {
        pattern = source.asset ? safePattern(source.asset) : /\.zip$/i;
    } catch (error) {
        throw new AppError('INVALID_ARGS', `The file pattern for ${label} in the game config can not be used: it ${error instanceof PatternError ? error.message : 'is not valid'}`);
    }
    const asset = release.assets.slice(0, MAX_RELEASE_ASSETS).find((a) => a.name.length <= MAX_ASSET_NAME && pattern.test(a.name));
    if (!asset) throw new AppError('NOT_FOUND', `The ${label} release on GitHub has no file matching ${source.asset ?? '*.zip'}`);
    const url = requireHttps(asset.browser_download_url, `The ${LOADER_LABELS[kind]} download`);
    // A moving tag ("experimental-latest") says nothing about the build; the file name does.
    const moving = /latest|nightly/i.test(release.tag_name);
    const version = moving ? asset.name.replace(ARCHIVE_FILE, '').replace(/^UE4SS_/i, '') : release.tag_name;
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
    // The file the config pins is never swapped for the link's (the caller only passes a link that fits it).
    const wanted = source.fileId ?? grant?.fileId;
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
    // The cached download is reused by file name, so the name carries a hash of the whole URL:
    // ".../latest/download/x.zip" or an edited config must not reuse an older archive of the same name.
    const tag = createHash('sha256').update(url.toString()).digest('hex').slice(0, 10);
    return { from: 'url', url: url.toString(), version: source.version ?? name.replace(ARCHIVE_FILE, ''), fileName: `url-${tag}-${name}`, ...(source.sha256 ? { sha256: source.sha256.toLowerCase() } : {}) };
}

/** What a reinstall would install now, looked up without downloading anything. */
export interface LatestRelease {
    /** Null when the source does not say (a direct link without a version). */
    version: string | null;
    /** The source names one fixed release (a GitHub tag, a Nexus file id, a direct link): it never moves on its own. */
    pinned: boolean;
    /** The account can't download it directly: it comes through Nexus' "Mod manager download". */
    needsNexusLink: boolean;
    nexusUrl: string | null;
}

/**
 * The release a reinstall of these sources would pick, in the same order resolveSource uses: a Nexus
 * source the account can't download directly is passed over for a later GitHub or link source, and
 * used (needing "Mod manager download") only when nothing else is listed. Nexus needs a linked account
 * to be looked up at all (NEXUS_NO_KEY otherwise).
 */
export async function latestRelease(kind: ModloaderKind, sources: readonly ModloaderSource[], deps: SourceDeps, signal?: AbortSignal): Promise<LatestRelease> {
    const state = deps.nexus.state();
    let nexusFallback: Extract<ModloaderSource, { type: 'nexus' }> | null = null;
    let noKey = false;
    const fromNexusFiles = async (source: Extract<ModloaderSource, { type: 'nexus' }>, needsNexusLink: boolean): Promise<LatestRelease> => {
        const files = await deps.nexus.getFiles(source.game, source.modId);
        const file = source.fileId !== undefined ? files.find((f) => f.fileId === source.fileId) : newestMainFile(files);
        if (!file) throw new AppError('NOT_FOUND', source.fileId !== undefined ? `File ${source.fileId} is no longer on the Nexus Mods page` : 'The Nexus Mods page has no main file');
        const nexusUrl = `https://www.nexusmods.com/${source.game}/mods/${source.modId}`;
        return { version: file.version || file.name || `file ${file.fileId}`, pinned: source.fileId !== undefined, needsNexusLink, nexusUrl };
    };
    for (const source of sources) {
        if (signal?.aborted) throw new AppError('CANCELLED', 'Cancelled');
        if (source.type === 'github') return { version: (await fromGithub(kind, source, deps, signal)).version, pinned: source.tag !== undefined, needsNexusLink: false, nexusUrl: null };
        if (source.type === 'url') return { version: source.version ?? null, pinned: true, needsNexusLink: false, nexusUrl: null };
        if (!state.hasKey) {
            noKey = true;
            continue;
        }
        if (canDownloadDirectly(state)) return fromNexusFiles(source, false);
        nexusFallback ??= source;
    }
    if (nexusFallback) return fromNexusFiles(nexusFallback, true);
    if (noKey) throw new AppError('NEXUS_NO_KEY', `Link your Nexus Mods account to check ${LOADER_LABELS[kind]} for updates.`);
    throw new AppError('UNSUPPORTED', `No download is configured for ${LOADER_LABELS[kind]}.`);
}

/**
 * The first usable source of `spec`, in order. A source that fails (GitHub rate limit, missing asset,
 * Nexus without Premium and without a matching nxm link…) is skipped with a log line. When none works:
 * NEXUS_PREMIUM_REQUIRED if a Nexus source was skipped for lack of Premium, else the first error.
 */
export async function resolveSource(spec: ModloaderSpec, deps: SourceDeps, options: ResolveOptions = {}): Promise<ResolvedSource> {
    const label = options.label ?? LOADER_LABELS[spec.kind];
    const log = options.log ?? (() => undefined);
    if (spec.sources.length === 0) throw new AppError('UNSUPPORTED', `No download is configured for ${label}.`);
    let firstError: AppError | null = null;
    let premiumSkipped = false;

    for (const source of spec.sources) {
        if (options.signal?.aborted) throw new AppError('CANCELLED', 'Cancelled');
        try {
            if (source.type === 'github') return await fromGithub(spec.kind, source, deps, options.signal);
            if (source.type === 'url') return fromUrl(spec.kind, source);

            const grant = options.nxm && nxmFits(source, options.nxm) ? options.nxm : null;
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
