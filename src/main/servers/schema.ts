/** Lenient schema and mapping for https://palhub.dekitarpg.com/api/server-ping. All text is untrusted. */
import { z } from 'zod';
import type { ServerEntry } from '@shared/types';
import { serverIdFromAddress } from '../base/ids';

const str = z.string().nullish().catch(null);
const num = z.number().nullish().catch(null);
/** `{ "<modId>": "<fileId>" }`, ids as strings or numbers. */
const modMap = z.record(z.string(), z.union([z.string(), z.number()])).nullish().catch(null);

export const rawServerSchema = z.object({
    palhubServerURL: z.string().min(1).max(512),
    serverName: str,
    serverDescription: str,
    longServerDescription: str,
    splashURL: str,
    logo: str,
    gameVersion: str,
    allowConnectPlatform: str,
    playerCount: num,
    serverPlayerMaxNum: num,
    // false, true, or a (masked) string depending on the server version
    serverPassword: z.union([z.boolean(), z.string()]).nullish().catch(null),
    discordServerID: str,
    discordURL: str,
    chat: str,
    mods: z.object({ required: modMap, optional: modMap }).nullish().catch(null),
});
export type RawServer = z.output<typeof rawServerSchema>;

export const serverPingSchema = z.object({
    servers: z.array(z.unknown()).transform((items) =>
        items.flatMap((item) => {
            const parsed = rawServerSchema.safeParse(item);
            return parsed.success ? [parsed.data] : [];
        }),
    ),
});

const MAX_ID = 2_147_483_647;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

function clip(value: string | null | undefined, max: number): string | null {
    if (value === null || value === undefined) return null;
    return value.length > max ? value.slice(0, max) : value;
}

function httpsOrNull(value: string | null | undefined): string | null {
    if (!value) return null;
    try {
        return new URL(value).protocol === 'https:' ? value : null;
    } catch {
        return null;
    }
}

function nonNegativeInt(value: number | null | undefined): number | null {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
}

function positiveId(raw: string | number): number | null {
    const text = String(raw).trim();
    if (!/^\d{1,10}$/.test(text)) return null;
    const value = Number(text);
    return value > 0 && value <= MAX_ID ? value : null;
}

export function modEntriesOf(map: Record<string, string | number> | null | undefined): { modId: number; fileId: number }[] {
    if (!map) return [];
    return Object.entries(map).flatMap(([modKey, fileValue]) => {
        const modId = positiveId(modKey);
        const fileId = positiveId(fileValue);
        return modId !== null && fileId !== null ? [{ modId, fileId }] : [];
    });
}

/** Accepts an invite code or a discord.gg / discord.com/invite URL; returns a canonical https invite link. */
export function discordInvite(...candidates: (string | null | undefined)[]): string | null {
    for (const candidate of candidates) {
        const value = candidate?.trim();
        if (!value) continue;
        if (/^[A-Za-z0-9-]{2,64}$/.test(value)) return `https://discord.gg/${value}`;
        const match = /^https:\/\/(?:www\.)?(?:discord\.gg|discord\.com\/invite)\/([A-Za-z0-9-]{2,64})\/?$/.exec(value);
        if (match?.[1]) return `https://discord.gg/${match[1]}`;
    }
    return null;
}

/** Server address usable for the launch config; null when it looks wrong. */
export function serverAddress(raw: RawServer): string | null {
    const address = raw.palhubServerURL.trim();
    return address.length > 0 && address.length <= 256 && !CONTROL_CHARS.test(address) ? address : null;
}

export function mapServer(raw: RawServer, hasSavedPassword: (serverId: string) => boolean): ServerEntry | null {
    const address = serverAddress(raw);
    if (!address) return null;
    const id = serverIdFromAddress(address);
    const password = raw.serverPassword;
    return {
        id,
        gameKey: 'palworld',
        name: clip(raw.serverName?.trim() || null, 200) ?? 'Unnamed server',
        description: clip(raw.serverDescription, 4000) ?? '',
        longDescription: clip(raw.longServerDescription, 100_000),
        splashUrl: httpsOrNull(raw.splashURL),
        logoUrl: httpsOrNull(raw.logo),
        gameVersion: clip(raw.gameVersion, 64),
        platform: clip(raw.allowConnectPlatform, 64),
        players: nonNegativeInt(raw.playerCount),
        maxPlayers: nonNegativeInt(raw.serverPlayerMaxNum),
        hasPassword: password === true || (typeof password === 'string' && password.length > 0),
        discordInvite: discordInvite(raw.discordServerID, raw.discordURL, raw.chat),
        requiredModCount: modEntriesOf(raw.mods?.required).length,
        optionalModCount: modEntriesOf(raw.mods?.optional).length,
        hasSavedPassword: hasSavedPassword(id),
    };
}
