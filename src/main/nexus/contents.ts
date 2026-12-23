/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/nexus/contents.ts
*
* Reads the file list Nexus publishes for each uploaded archive. Nexus has two formats:
*  - newer uploads (stored as `xx/xx/xx/<uuid>`): a manifest on mod-file-manifests.nexusmods.com,
*    `{ version, archive, files: [{ file_path, file_size, file_hashes }] }`;
*  - older uploads: the "Preview file contents" tree on file-metadata.nexusmods.com,
*    `{ name: '', children: [{ name, size: '1.2 kB', children? }] }` (some nodes also carry path/type).
* Not every file has either; that is shown as "no list", not an error.
*
*/
import { z } from 'zod';
import { AppError } from '@shared/errors';
import type { ArchiveEntry, NexusFileContents } from '@shared/types';
import { contentLength, getFollowingRedirects, toNetworkError } from '../net/http';
import type { FetchLike } from '../net/http';
import { lenientArray } from './schemas';

/** More than any real mod archive lists; past this the tree is cut short and marked truncated. */
export const MAX_CONTENT_ENTRIES = 5000;
const MAX_DEPTH = 64;
const MAX_BYTES = 8 * 1024 * 1024;
const TIMEOUT_MS = 20_000;

const GRAPHQL_URL = 'https://api.nexusmods.com/v2/graphql';
const MANIFEST_HOST = 'https://mod-file-manifests.nexusmods.com';
const LEGACY_PREVIEW_ROOT = 'https://file-metadata.nexusmods.com/file/production-nexus-files-s3-meta';
/** How Nexus stores newer uploads; these have a manifest instead of a preview tree. */
const STORAGE_KEY = /^[0-9a-f]{2}\/[0-9a-f]{2}\/[0-9a-f]{2}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The preview link of a file, or null unless it is https on a nexusmods.com host. */
export function contentsUrlOrNull(value: string | null | undefined): string | null {
    if (!value) return null;
    try {
        const url = new URL(value);
        const host = url.hostname.toLowerCase();
        const nexus = host === 'nexusmods.com' || host.endsWith('.nexusmods.com');
        return url.protocol === 'https:' && nexus && !url.username && !url.password ? url.href : null;
    } catch {
        return null;
    }
}

const UNITS: Record<string, number> = { b: 1, byte: 1, bytes: 1, kb: 1024, kib: 1024, mb: 1024 ** 2, mib: 1024 ** 2, gb: 1024 ** 3, gib: 1024 ** 3 };

/** "12.5 kB" / "1,024 bytes" → bytes; 0 when unreadable. */
export function parsePreviewSize(value: unknown): number {
    if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
    if (typeof value !== 'string') return 0;
    const match = /^\s*([\d.,]+)\s*([a-z]*)\s*$/i.exec(value);
    if (!match) return 0;
    const amount = Number((match[1] ?? '').replace(/,/g, ''));
    const unit = UNITS[(match[2] || 'b').toLowerCase()];
    return Number.isFinite(amount) && unit ? Math.floor(amount * unit) : 0;
}

interface PreviewNode {
    path?: unknown;
    name?: unknown;
    type?: unknown;
    size?: unknown;
    children?: unknown;
}

const isNode = (value: unknown): value is PreviewNode => typeof value === 'object' && value !== null && !Array.isArray(value);

function cleanPath(value: string): string {
    return value.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
}

/** Flattens the preview tree into archive entries (directories end with "/"). Never throws on odd input. */
export function previewEntries(tree: unknown): NexusFileContents {
    const entries: ArchiveEntry[] = [];
    let truncated = false;
    const stack: { node: PreviewNode; parent: string; depth: number }[] = [];
    const pushChildren = (node: PreviewNode, parent: string, depth: number) => {
        if (!Array.isArray(node.children)) return;
        if (depth > MAX_DEPTH) {
            truncated = true;
            return;
        }
        for (let i = node.children.length - 1; i >= 0; i--) {
            const child: unknown = node.children[i];
            if (isNode(child)) stack.push({ node: child, parent, depth });
        }
    };
    if (isNode(tree)) pushChildren(tree, '', 0);
    else if (Array.isArray(tree)) pushChildren({ children: tree }, '', 0);

    while (stack.length) {
        const { node, parent, depth } = stack.pop()!;
        const name = typeof node.name === 'string' ? cleanPath(node.name) : '';
        const path = typeof node.path === 'string' && node.path.trim() ? cleanPath(node.path) : parent && name ? `${parent}/${name}` : name;
        if (!path || path.split('/').some((part) => part === '..')) continue;
        if (entries.length >= MAX_CONTENT_ENTRIES) {
            truncated = true;
            break;
        }
        const isDirectory = node.type === 'directory' || (node.type !== 'file' && Array.isArray(node.children));
        entries.push({ path: isDirectory ? `${path}/` : path, isDirectory, sizeBytes: isDirectory ? 0 : parsePreviewSize(node.size) });
        if (isDirectory) pushChildren(node, path, depth + 1);
    }
    return { entries, truncated };
}

/** Entries of a newer-format manifest (`files: [{ file_path, file_size }]`); folders are implied by the paths. */
export function manifestEntries(files: readonly unknown[]): NexusFileContents {
    const entries: ArchiveEntry[] = [];
    for (const file of files) {
        if (entries.length >= MAX_CONTENT_ENTRIES) return { entries, truncated: true };
        if (!isNode(file)) continue;
        const raw = (file as { file_path?: unknown }).file_path;
        if (typeof raw !== 'string') continue;
        const path = cleanPath(raw);
        if (!path || path.split('/').some((part) => part === '..')) continue;
        entries.push({ path, isDirectory: false, sizeBytes: parsePreviewSize((file as { file_size?: unknown }).file_size) });
    }
    return { entries, truncated: false };
}

/** Reads either format Nexus publishes. */
export function parseContents(json: unknown): NexusFileContents {
    if (isNode(json) && Array.isArray((json as { files?: unknown }).files)) return manifestEntries((json as { files: unknown[] }).files);
    return previewEntries(json);
}

/** Manifest URL for a newer upload's storage key, else null. */
export function manifestUrl(uri: string | null | undefined): string | null {
    return uri && STORAGE_KEY.test(uri) ? `${MANIFEST_HOST}/${uri.toLowerCase()}` : null;
}

/** Preview-tree URL for an older upload (as Nexus's own files tab builds it), else null. */
export function legacyPreviewUrl(gameId: number, modId: number, uri: string | null | undefined): string | null {
    if (!uri || STORAGE_KEY.test(uri) || uri.includes('..') || uri.includes('/') || uri.includes('\\')) return null;
    return contentsUrlOrNull(`${LEGACY_PREVIEW_ROOT}/${gameId}/${modId}/${encodeURIComponent(uri)}.json`);
}

const scalar = z.union([z.string(), z.number()]);
const gameDataSchema = z.object({ game: z.object({ id: scalar }).nullish() });
const modFilesDataSchema = z.object({ modFiles: lenientArray(z.object({ fileId: scalar, uri: z.string().nullish().catch(null) })).nullish() });

/** Where a file is stored on Nexus: the game's numeric id and the file's `uri`, from the public GraphQL API. */
export class FileLocator {
    private readonly gameIds = new Map<string, number>();

    constructor(private readonly fetchImpl: FetchLike, private readonly headers: () => Record<string, string>) {}

    /** The query's `data`, validated; null when Nexus answered with an error or something of another shape. */
    private async query<T>(query: string, variables: Record<string, unknown>, schema: z.ZodType<T>): Promise<T | null> {
        let response: Response;
        try {
            response = await this.fetchImpl(GRAPHQL_URL, {
                method: 'POST',
                headers: { ...this.headers(), 'content-type': 'application/json' },
                body: JSON.stringify({ query, variables }),
                redirect: 'error',
                signal: AbortSignal.timeout(TIMEOUT_MS),
            });
        } catch (error) {
            throw toNetworkError(error, GRAPHQL_URL, undefined, 'Looking up the file on Nexus Mods');
        }
        if (!response.ok) {
            await response.body?.cancel().catch(() => undefined);
            return null;
        }
        const body: unknown = await response.json().catch(() => null);
        const parsed = z.object({ data: schema }).safeParse(body);
        return parsed.success ? parsed.data.data : null;
    }

    async gameId(slug: string): Promise<number | null> {
        const known = this.gameIds.get(slug);
        if (known) return known;
        const data = await this.query('query ($slug: String) { game(domainName: $slug) { id } }', { slug }, gameDataSchema);
        const id = Number(data?.game?.id);
        if (!Number.isSafeInteger(id) || id <= 0) return null;
        this.gameIds.set(slug, id);
        return id;
    }

    async locate(slug: string, modId: number, fileId: number): Promise<{ gameId: number; uri: string | null } | null> {
        const gameId = await this.gameId(slug);
        if (!gameId) return null;
        const data = await this.query(
            'query ($modId: ID!, $gameId: ID!) { modFiles(modId: $modId, gameId: $gameId) { fileId uri } }',
            { modId: String(modId), gameId: String(gameId) },
            modFilesDataSchema,
        );
        const file = data?.modFiles?.find((f) => Number(f.fileId) === fileId);
        return { gameId, uri: typeof file?.uri === 'string' ? file.uri : null };
    }
}

/**
 * Tries each link in turn (manifest first) and returns the first list with anything in it; null when
 * none has one. A failure is only reported when no link worked.
 */
export async function firstFileContents(fetchImpl: FetchLike, urls: readonly (string | null)[]): Promise<NexusFileContents | null> {
    let failure: unknown = null;
    for (const url of new Set(urls.filter((u): u is string => Boolean(u)))) {
        try {
            const contents = await fetchFileContents(fetchImpl, url);
            if (contents && contents.entries.length > 0) return contents;
        } catch (error) {
            failure = error;
        }
    }
    if (failure) throw failure;
    return null;
}

/** Fetches and reads one contents list; null when Nexus has none at that link (404/403 or not JSON). */
export async function fetchFileContents(fetchImpl: FetchLike, url: string): Promise<NexusFileContents | null> {
    const checked = contentsUrlOrNull(url);
    if (!checked) return null;
    let response: Response;
    try {
        response = await getFollowingRedirects(checked, { fetch: fetchImpl, allowHttp: false, maxRedirects: 3, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (error) {
        throw toNetworkError(error, checked, undefined, 'Loading the file contents');
    }
    if (response.status === 404 || response.status === 403) {
        await response.body?.cancel().catch(() => undefined);
        return null;
    }
    if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new AppError('NEXUS_ERROR', `Nexus Mods could not list this file's contents (HTTP ${response.status}).`);
    }
    const length = contentLength(response);
    if (length !== null && length > MAX_BYTES) {
        await response.body?.cancel().catch(() => undefined);
        throw new AppError('NEXUS_ERROR', "This file's contents list is too large to show.");
    }
    const text = await response.text();
    if (text.length > MAX_BYTES) throw new AppError('NEXUS_ERROR', "This file's contents list is too large to show.");
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        // The CDN answers missing previews with an HTML page on some paths.
        return null;
    }
    return parseContents(parsed);
}
