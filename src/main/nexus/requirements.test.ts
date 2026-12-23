/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/nexus/requirements.test.ts
*
* Tests for reading the requirements answer of the Nexus GraphQL API.
*
*/
import { describe, expect, it } from 'vitest';
import { RequirementsLookup, requirementsResponseSchema } from './requirements';
import { fakeFetch, json } from './testing/fakes';

const node = (extra: Record<string, unknown> = {}) => ({
    modId: 10,
    game: { id: 6063, domainName: 'palworld' },
    modRequirements: { nexusRequirements: { nodes: [{ modId: '20', modName: 'Lib', url: '', notes: 'needed', externalRequirement: false, gameId: '6063' }] } },
    ...extra,
});
const lookup = (body: unknown, status = 200) => {
    const fetcher = fakeFetch({ '/v2/graphql': () => (typeof body === 'string' ? new Response(body, { status }) : json(body, { status })) });
    return new RequirementsLookup(fetcher.impl, () => ({}));
};
const ask = (l: RequirementsLookup) => l.of([{ game: 'palworld', modId: 10 }]).then((map) => map.get('palworld:10'));

describe('RequirementsLookup', () => {
    it('reads a well-formed answer', async () => {
        expect(await ask(lookup({ data: { legacyModsByDomain: { nodes: [node()] } } }))).toEqual([
            { name: 'Lib', notes: 'needed', url: 'https://www.nexusmods.com/palworld/mods/20', nexus: { game: 'palworld', modId: 20 } },
        ]);
    });

    it('degrades field by field: wrong-typed fields become null and malformed items are dropped', async () => {
        const body = {
            data: {
                legacyModsByDomain: {
                    nodes: [
                        'junk',
                        { game: { id: 6063, domainName: 'palworld' } },
                        node({ modRequirements: { nexusRequirements: { nodes: [42, { modName: { x: 1 }, url: 'https://github.com/UE4SS-RE/RE-UE4SS', notes: 7, externalRequirement: 'yes' }] } } }),
                    ],
                },
            },
        };
        expect(await ask(lookup(body))).toEqual([{ name: 'https://github.com/UE4SS-RE/RE-UE4SS', notes: '', url: 'https://github.com/UE4SS-RE/RE-UE4SS', nexus: null }]);
    });

    it('treats an empty result as no requirements', async () => {
        expect(await ask(lookup({ data: { legacyModsByDomain: null } }))).toEqual([]);
        expect(await ask(lookup({ data: null, errors: [{ message: 'x' }] }))).toEqual([]);
    });

    it('refuses an answer of another shape instead of reading it as "no requirements"', async () => {
        for (const body of [[1, 2], { data: 5 }, { data: { legacyModsByDomain: 'nope' } }, { data: { legacyModsByDomain: { nodes: {} } } }]) {
            await expect(ask(lookup(body))).rejects.toMatchObject({ code: 'NEXUS_ERROR', message: 'Nexus Mods sent an unexpected response.' });
        }
        await expect(ask(lookup('<html>'))).rejects.toMatchObject({ code: 'NEXUS_ERROR', message: 'Nexus Mods sent an unreadable response.' });
    });

    it('exports the schema it validates with', () => {
        expect(requirementsResponseSchema.safeParse({ data: { legacyModsByDomain: { nodes: [node()] } } }).success).toBe(true);
    });
});
