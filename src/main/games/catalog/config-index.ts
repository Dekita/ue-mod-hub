/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/catalog/config-index.ts
*
* Reads the index of the game configs anyone can get: where each one is on Nexus Mods (the place
* to get it) and, when it is not there, the GitHub download with its SHA-256.
*
* The index is fetched from the project's GitHub (CONFIG_INDEX_URL) at most once an hour. The last
* copy that was read is kept in the state folder, and the copy shipped with the app is used when
* neither can be had, so the list is never empty because the app is offline. Each entry is checked
* on its own: one that does not validate is dropped and the others are kept.
*
*/
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { IMAGE_HOST } from '@shared/csp';
import type { Logger } from '../../core';
import { readJsonFile, writeJsonFileAtomic } from '../../base/json-file';
import { isRecord } from '../../base/values';
import { GAME_KEY_PATTERN } from './schema';

/** The index file, in the app's resources folder (shipped copy) and in the state folder (last fetched copy). */
export const CONFIG_INDEX_FILE = 'config-index.json';
/** How long a fetched index is used before it is fetched again. */
export const CONFIG_INDEX_TTL_MS = 60 * 60 * 1000;
const MAX_INDEX_BYTES = 512 * 1024;
/** Where a GitHub-hosted config may be downloaded from (redirects are followed by the downloader, https only). */
const GITHUB_HOSTS = new Set(['github.com', 'raw.githubusercontent.com']);

const httpsOn = (allowed: (host: string) => boolean) =>
    z
        .string()
        .max(2048)
        .refine((value) => {
            try {
                const url = new URL(value);
                return url.protocol === 'https:' && url.username === '' && url.password === '' && allowed(url.hostname.toLowerCase());
            } catch {
                return false;
            }
        }, 'must be an https link on an allowed host');

const entrySchema = z.object({
    key: z.string().regex(GAME_KEY_PATTERN),
    name: z.string().trim().min(1).max(80),
    /** The config's page on Nexus Mods: the game's domain and the mod id. The place to get it from. */
    nexus: z
        .object({ game: z.string().regex(/^[a-z0-9][a-z0-9-]{0,79}$/), modId: z.number().int().positive() })
        .nullable()
        .default(null),
    /** A download of the config archive, used only when it is not on Nexus Mods. */
    github: z
        .object({
            url: httpsOn((host) => GITHUB_HOSTS.has(host)),
            sha256: z.string().regex(/^[0-9a-f]{64}$/),
        })
        .nullable()
        .default(null),
    /** A picture for the game before its config is installed (Nexus Mods' image hosts only, as the page allows). */
    picture: httpsOn((host) => host === IMAGE_HOST || host.endsWith(`.${IMAGE_HOST}`))
        .nullable()
        .default(null),
});

export type ConfigIndexEntry = z.infer<typeof entrySchema>;

/** The valid entries of an index, those that can be got from somewhere, once per key; null when it is not an index at all. */
export function parseConfigIndex(raw: unknown): ConfigIndexEntry[] | null {
    if (!isRecord(raw) || raw['format'] !== 'uemodhub.config-index' || raw['version'] !== 1 || !Array.isArray(raw['games'])) return null;
    const seen = new Set<string>();
    const entries: ConfigIndexEntry[] = [];
    for (const item of raw['games']) {
        const parsed = entrySchema.safeParse(item);
        if (!parsed.success || seen.has(parsed.data.key) || (!parsed.data.nexus && !parsed.data.github)) continue;
        seen.add(parsed.data.key);
        entries.push(parsed.data);
    }
    return entries;
}

export interface ConfigIndexDeps {
    /** The shipped copy's folder (core.paths.resourcesDir). */
    resourcesDir: string;
    stateDir: string;
    url: string;
    fetchText(url: string, options: { maxBytes: number; timeoutMs: number }): Promise<string>;
    logger: Logger;
    now?: () => number;
}

export interface ConfigIndex {
    /** The entries, fetched again when the copy in use is older than an hour (or with `refresh`). Never throws. */
    entries(options?: { refresh?: boolean }): Promise<ConfigIndexEntry[]>;
    /** The entry for `key`, from the copy in use (fetched first if there is none yet). */
    entry(key: string): Promise<ConfigIndexEntry | null>;
}

export function createConfigIndex(deps: ConfigIndexDeps): ConfigIndex {
    const now = deps.now ?? Date.now;
    const savedFile = join(deps.stateDir, CONFIG_INDEX_FILE);
    let current: { entries: ConfigIndexEntry[]; fetchedAt: number } | null = null;
    let running: Promise<ConfigIndexEntry[]> | null = null;

    const fallback = async (): Promise<ConfigIndexEntry[]> => {
        const saved = await readJsonFile(savedFile, z.unknown());
        const fromSaved = saved.kind === 'ok' ? parseConfigIndex(saved.value) : null;
        if (fromSaved) return fromSaved;
        try {
            return parseConfigIndex(JSON.parse(readFileSync(join(deps.resourcesDir, CONFIG_INDEX_FILE), 'utf8'))) ?? [];
        } catch (error) {
            deps.logger.warn('could not read the game config index shipped with the app', error);
            return [];
        }
    };

    const load = async (): Promise<ConfigIndexEntry[]> => {
        try {
            const raw: unknown = JSON.parse(await deps.fetchText(deps.url, { maxBytes: MAX_INDEX_BYTES, timeoutMs: 10_000 }));
            const entries = parseConfigIndex(raw);
            if (!entries) throw new Error('not a game config index');
            await writeJsonFileAtomic(savedFile, raw).catch((error: unknown) => deps.logger.warn('could not save the game config index', error));
            current = { entries, fetchedAt: now() };
            return entries;
        } catch (error) {
            deps.logger.info(`using the saved game config index (${error instanceof Error ? error.message : String(error)})`);
            const entries = current?.entries ?? (await fallback());
            // Not fetched again on every call while offline: the next try is after the usual wait.
            current = { entries, fetchedAt: now() };
            return entries;
        }
    };

    const entries = async (options?: { refresh?: boolean }): Promise<ConfigIndexEntry[]> => {
        if (!options?.refresh && current && now() - current.fetchedAt < CONFIG_INDEX_TTL_MS) return current.entries;
        running ??= load().finally(() => (running = null));
        return running;
    };

    return {
        entries,
        async entry(key) {
            const list = current?.entries ?? (await entries());
            return list.find((item) => item.key === key) ?? null;
        },
    };
}
