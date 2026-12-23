/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/nexus/requirements.ts
*
* The "Requirements" a mod's author lists on its Nexus Mods page (other Nexus mods, or things hosted
* elsewhere such as RE-UE4SS on GitHub), from the public GraphQL API. Many mods are asked for in one
* request, and answers are kept in memory for a while.
*
*/
import { z } from 'zod';
import { AppError } from '@shared/errors';
import type { NexusRequirement } from '@shared/types';
import type { FetchLike } from '../net/http';
import { toNetworkError } from '../net/http';
import { lenientArray } from './schemas';

const GRAPHQL_URL = 'https://api.nexusmods.com/v2/graphql';
const TIMEOUT_MS = 20_000;
const BATCH = 50;
const KEEP_MS = 30 * 60_000;

const QUERY = `query ($ids: [CompositeDomainWithIdInput!]!, $count: Int) {
  legacyModsByDomain(ids: $ids, count: $count) {
    nodes { modId game { id domainName } modRequirements { nexusRequirements { nodes { modId modName url notes externalRequirement gameId } } } }
  }
}`;

/**
 * The GraphQL answer, validated like every other Nexus response: the envelope must have the
 * expected shape; single fields of the wrong type become null and malformed list items are dropped.
 */
const scalar = z.union([z.string(), z.number()]).nullish().catch(null);
const text = z.string().nullish().catch(null);
const rawRequirementSchema = z.object({ modId: scalar, modName: text, url: text, notes: text, externalRequirement: z.boolean().nullish().catch(null), gameId: scalar });
const nodeSchema = z.object({
    modId: z.union([z.string(), z.number()]),
    game: z.object({ id: z.number().nullish().catch(null), domainName: text }).nullish().catch(null),
    modRequirements: z
        .object({ nexusRequirements: z.object({ nodes: lenientArray(rawRequirementSchema).nullish().catch(null) }).nullish().catch(null) })
        .nullish()
        .catch(null),
});
export const requirementsResponseSchema = z.object({
    data: z.object({ legacyModsByDomain: z.object({ nodes: lenientArray(nodeSchema).nullish() }).nullish() }).nullish(),
});

interface RawRequirement {
    modId?: unknown;
    modName?: unknown;
    url?: unknown;
    notes?: unknown;
    externalRequirement?: unknown;
    gameId?: unknown;
}

/** A requirement's link, when it is https (anything else is dropped). */
function httpsUrl(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    try {
        const url = new URL(value.trim());
        return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
    } catch {
        return null;
    }
}

/**
 * One requirement as the app uses it: a Nexus mod (its game and id, read from its link) or something elsewhere.
 * Nexus usually leaves the link empty for a mod of the same game and gives only its id and game id, so
 * `owner` (the requiring mod's game) places those.
 */
export function toRequirement(raw: RawRequirement, owner?: { domain: string; gameId: number }): NexusRequirement | null {
    const name = typeof raw.modName === 'string' ? raw.modName.trim().slice(0, 200) : '';
    const url = httpsUrl(raw.url);
    const notes = typeof raw.notes === 'string' ? raw.notes.trim().slice(0, 1000) : '';
    const page = url ? /^https:\/\/(?:www\.)?nexusmods\.com\/([a-z0-9-]+)\/mods\/(\d+)/i.exec(url) : null;
    const modId = page ? Number(page[2]) : Number(raw.modId);
    const sameGame = !page && owner !== undefined && Number(raw.gameId) === owner.gameId;
    const game = page ? (page[1] ?? '').toLowerCase() : sameGame ? owner.domain : null;
    if (raw.externalRequirement !== true && game && Number.isSafeInteger(modId) && modId > 0) {
        return { name: name || `Mod ${modId}`, notes, url: url ?? `https://www.nexusmods.com/${game}/mods/${modId}`, nexus: { game, modId } };
    }
    if (!name && !url) return null;
    return { name: name || (url ?? ''), notes, url, nexus: null };
}

export class RequirementsLookup {
    private readonly known = new Map<string, { at: number; list: NexusRequirement[] }>();

    constructor(
        private readonly fetchImpl: FetchLike,
        private readonly headers: () => Record<string, string>,
        private readonly now: () => number = Date.now,
    ) {}

    /** Requirements of each mod (key "<game>:<modId>"); mods Nexus does not know get an empty list. */
    async of(mods: readonly { game: string; modId: number }[], refresh = false): Promise<Map<string, NexusRequirement[]>> {
        const result = new Map<string, NexusRequirement[]>();
        const wanted: { game: string; modId: number }[] = [];
        for (const mod of mods) {
            const key = `${mod.game}:${mod.modId}`;
            const hit = this.known.get(key);
            if (hit && !refresh && this.now() - hit.at < KEEP_MS) result.set(key, hit.list);
            else if (!wanted.some((w) => w.game === mod.game && w.modId === mod.modId)) wanted.push(mod);
        }
        for (let i = 0; i < wanted.length; i += BATCH) {
            const batch = wanted.slice(i, i + BATCH);
            const nodes = await this.query(batch);
            for (const mod of batch) {
                const node = nodes.find((n) => Number(n.modId) === mod.modId && n.game?.domainName?.toLowerCase() === mod.game);
                const raw = node?.modRequirements?.nexusRequirements?.nodes ?? [];
                const owner = typeof node?.game?.id === 'number' ? { domain: mod.game, gameId: node.game.id } : undefined;
                const list = raw.map((r) => toRequirement(r, owner)).filter((r): r is NexusRequirement => r !== null);
                const key = `${mod.game}:${mod.modId}`;
                this.known.set(key, { at: this.now(), list });
                result.set(key, list);
            }
        }
        return result;
    }

    private async query(batch: readonly { game: string; modId: number }[]) {
        let response: Response;
        try {
            response = await this.fetchImpl(GRAPHQL_URL, {
                method: 'POST',
                headers: { ...this.headers(), 'content-type': 'application/json' },
                body: JSON.stringify({ query: QUERY, variables: { ids: batch.map((m) => ({ gameDomain: m.game, modId: m.modId })), count: batch.length } }),
                redirect: 'error',
                signal: AbortSignal.timeout(TIMEOUT_MS),
            });
        } catch (error) {
            throw toNetworkError(error, GRAPHQL_URL, undefined, "Looking up the mods' requirements on Nexus Mods");
        }
        if (!response.ok) {
            await response.body?.cancel().catch(() => undefined);
            throw new AppError('NEXUS_ERROR', `Nexus Mods returned an error looking up requirements (HTTP ${response.status}).`);
        }
        let json: unknown;
        try {
            json = await response.json();
        } catch {
            throw new AppError('NEXUS_ERROR', 'Nexus Mods sent an unreadable response.');
        }
        const parsed = requirementsResponseSchema.safeParse(json);
        if (!parsed.success) throw new AppError('NEXUS_ERROR', 'Nexus Mods sent an unexpected response.');
        return parsed.data.data?.legacyModsByDomain?.nodes ?? [];
    }
}
