import { rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AppError } from '@shared/errors';
import type { ServerEntry } from '@shared/types';
import type { Core, ServersService } from '../core';
import { modEntriesOf, mapServer, serverAddress, serverPingSchema } from './schema';
import type { RawServer } from './schema';

export const SERVER_LIST_URL = 'https://palhub.dekitarpg.com/api/server-ping';
export const LAUNCH_CONFIG_FILE = 'palhub.launch.config.json';
const LIST_TTL_MS = 60_000;
const PALWORLD = 'palworld';

export type ServersDeps = Pick<Core, 'downloads' | 'games' | 'secrets' | 'logger' | 'modloader'>;

export interface ServersServiceImpl extends ServersService {
    list(gameId: string, refresh?: boolean): Promise<ServerEntry[]>;
    join(args: { gameId: string; serverId: string; password?: string; remember?: boolean }): Promise<void>;
    forgetPassword(serverId: string): void;
}

interface Listing {
    entry: ServerEntry;
    raw: RawServer;
    address: string;
}

/** `core` members are read lazily, so this may be built before the other services. */
export function createServersServiceImpl(core: ServersDeps, options: { now?: () => number } = {}): ServersServiceImpl {
    const logger = core.logger.child('servers');
    const now = options.now ?? Date.now;
    let cache: { at: number; listings: Map<string, Listing> } | null = null;
    let inflight: Promise<Map<string, Listing>> | null = null;

    async function fetchListings(): Promise<Map<string, Listing>> {
        const text = await core.downloads.text(SERVER_LIST_URL, { timeoutMs: 15_000, maxBytes: 5 * 1024 * 1024 });
        let json: unknown;
        try {
            json = JSON.parse(text);
        } catch {
            throw new AppError('NETWORK', 'The server list could not be read.');
        }
        const parsed = serverPingSchema.safeParse(json);
        if (!parsed.success) throw new AppError('NETWORK', 'The server list has an unexpected format.');
        const listings = new Map<string, Listing>();
        for (const raw of parsed.data.servers) {
            const entry = mapServer(raw, () => false);
            const address = serverAddress(raw);
            if (entry && address && !listings.has(entry.id)) listings.set(entry.id, { entry, raw, address });
        }
        logger.debug(`server list: ${listings.size} servers`);
        return listings;
    }

    async function listings(refresh: boolean): Promise<Map<string, Listing>> {
        if (!refresh && cache && now() - cache.at < LIST_TTL_MS) return cache.listings;
        inflight ??= fetchListings()
            .then((result) => {
                cache = { at: now(), listings: result };
                return result;
            })
            .finally(() => {
                inflight = null;
            });
        return inflight;
    }

    /** Uses any cached listing (even past the TTL) before fetching; the user picked it from that list. */
    async function findListing(serverId: string): Promise<Listing> {
        const listing = cache?.listings.get(serverId) ?? (await listings(true)).get(serverId);
        if (!listing) throw new AppError('NOT_FOUND', 'That server is no longer listed.');
        return listing;
    }

    function withSavedPassword(entry: ServerEntry): ServerEntry {
        return { ...entry, hasSavedPassword: core.secrets.getServerPassword(entry.id) !== null };
    }

    return {
        async list(gameId, refresh = false) {
            const game = (await core.games.list()).find((g) => g.id === gameId);
            if (!game) throw new AppError('GAME_NOT_FOUND', 'That game is not managed by the app.');
            if (game.gameKey !== PALWORLD) return [];
            return [...(await listings(refresh)).values()].map((listing) => withSavedPassword(listing.entry));
        },

        async modEntries(serverId, includeOptional) {
            const { entry, raw } = await findListing(serverId);
            const entries = [...modEntriesOf(raw.mods?.required), ...(includeOptional ? modEntriesOf(raw.mods?.optional) : [])];
            return { title: `${entry.name} mods`, gameKey: PALWORLD, entries };
        },

        async join({ gameId, serverId, password, remember }) {
            const game = await core.games.resolve(gameId);
            if (game.gameKey !== PALWORLD || game.variant !== 'game') {
                throw new AppError('UNSUPPORTED', 'Servers can only be joined from Palworld (the full game, not the demo or server).');
            }
            const { entry, address } = await findListing(serverId);
            const saved = core.secrets.getServerPassword(serverId);
            const pass = password ?? saved ?? '';
            if (entry.hasPassword && pass.length === 0) throw new AppError('INVALID_ARGS', 'This server needs a password.');
            if (remember === true && password !== undefined && password.length > 0) core.secrets.setServerPassword(serverId, password);
            if (remember === false) core.secrets.setServerPassword(serverId, null);

            const file = join(game.paths.content, LAUNCH_CONFIG_FILE);
            const content = `${JSON.stringify({ 'auto-join-server': { path: address, pass } }, null, 4)}\n`;
            try {
                await writeFile(`${file}.tmp`, content, 'utf8');
                await rename(`${file}.tmp`, file);
            } catch (error) {
                throw new AppError('IO', 'Could not write the auto-join file into the game folder.', { cause: error });
            }
            // The bundled helper mod reads the auto-join file; a failure here must not block playing.
            await core.modloader.installAppMods(game).catch((error: unknown) => logger.warn('could not install the bundled server helper mods', error));
            logger.info(`joining server ${serverId}`);
            await core.games.launch(gameId);
        },

        forgetPassword(serverId) {
            core.secrets.setServerPassword(serverId, null);
        },
    };
}
