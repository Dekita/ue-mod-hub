/**
 * Mod search through the public Nexus GraphQL v2 API. Sent without any API key or user data.
 * Schema confirmed by introspection: `mods(filter: ModsFilter, sort: [ModsSort!], offset, count): ModPage`
 * with `nameStemmed: [{ value, op: MATCHES }]` and `gameDomainName: [{ value, op: EQUALS }]`.
 */
import { z } from 'zod';
import { AppError } from '@shared/errors';
import type { NexusMod } from '@shared/types';
import type { FetchLike } from '../net/http';
import { APP_NAME } from './client';
import { httpsOrNull, modPageUrl } from './map';
import { lenientArray } from './schemas';

export const NEXUS_GRAPHQL_URL = 'https://api.nexusmods.com/v2/graphql';
export const SEARCH_PAGE_SIZE = 20;

const SEARCH_QUERY = `query ModSearch($game: String!, $query: String!, $offset: Int, $count: Int) {
  mods(
    filter: { op: AND, gameDomainName: [{ value: $game, op: EQUALS }], nameStemmed: [{ value: $query, op: MATCHES }] }
    sort: [{ relevance: { direction: DESC } }]
    offset: $offset
    count: $count
  ) {
    totalCount
    nodes { modId name summary version author pictureUrl downloads endorsements createdAt updatedAt adultContent status uploader { name memberId } }
  }
}`;

const str = z.string().nullish().catch(null);
const num = z.number().nullish().catch(null);

const nodeSchema = z.object({
    modId: z.number().int().positive(),
    name: str,
    summary: str,
    version: str,
    author: str,
    pictureUrl: str,
    downloads: num,
    endorsements: num,
    createdAt: str,
    updatedAt: str,
    adultContent: z.boolean().nullish().catch(null),
    status: str,
    uploader: z.object({ name: str, memberId: num }).nullish().catch(null),
});
type SearchNode = z.output<typeof nodeSchema>;

const responseSchema = z.object({
    data: z
        .object({ mods: z.object({ totalCount: z.number().int().nonnegative(), nodes: lenientArray(nodeSchema) }).nullish() })
        .nullish(),
    errors: z.array(z.unknown()).nullish(),
});

function isoOrNull(value: string | null | undefined): string | null {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function mapNode(node: SearchNode, gameSlug: string): NexusMod {
    const memberId = node.uploader?.memberId;
    return {
        modId: node.modId,
        gameSlug,
        name: node.name ?? `Mod ${node.modId}`,
        summary: node.summary ?? '',
        description: null,
        pictureUrl: httpsOrNull(node.pictureUrl),
        version: node.version ?? '',
        author: node.author ?? '',
        uploaderName: node.uploader?.name ?? node.author ?? '',
        uploaderProfileUrl: typeof memberId === 'number' && memberId > 0 ? `https://www.nexusmods.com/users/${Math.floor(memberId)}` : null,
        downloads: Math.max(0, Math.floor(node.downloads ?? 0)),
        uniqueDownloads: 0,
        endorsements: Math.max(0, Math.floor(node.endorsements ?? 0)),
        createdAt: isoOrNull(node.createdAt),
        updatedAt: isoOrNull(node.updatedAt),
        available: node.status ? node.status === 'published' : true,
        adult: node.adultContent === true,
        url: modPageUrl(gameSlug, node.modId),
    };
}

export async function searchMods(
    fetchImpl: FetchLike,
    appVersion: string,
    args: { gameSlug: string; query: string; offset: number },
): Promise<{ mods: NexusMod[]; total: number }> {
    let response: Response;
    try {
        response = await fetchImpl(NEXUS_GRAPHQL_URL, {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                accept: 'application/json',
                'application-name': APP_NAME,
                'application-version': appVersion,
                'user-agent': `${APP_NAME}/${appVersion} (${process.platform}; Node ${process.versions.node})`,
            },
            body: JSON.stringify({
                query: SEARCH_QUERY,
                variables: { game: args.gameSlug, query: args.query, offset: args.offset, count: SEARCH_PAGE_SIZE },
            }),
            redirect: 'error',
            signal: AbortSignal.timeout(20_000),
        });
    } catch (error) {
        throw new AppError('NETWORK', 'Could not reach Nexus Mods. Check your connection.', { cause: error });
    }
    if (response.status === 429) throw new AppError('NEXUS_RATE_LIMITED', 'Nexus Mods request limit reached. Try again later.');
    if (!response.ok) throw new AppError('NEXUS_ERROR', `Nexus Mods search failed (HTTP ${response.status}).`);
    const parsed = responseSchema.safeParse(await response.json().catch(() => null));
    const mods = parsed.success ? parsed.data.data?.mods : null;
    if (!mods) throw new AppError('NEXUS_ERROR', 'Nexus Mods search returned an unexpected response.');
    return { mods: mods.nodes.map((node) => mapNode(node, args.gameSlug)), total: mods.totalCount };
}
