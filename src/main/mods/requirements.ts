/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/requirements.ts
*
* Checks the "Requirements" a mod lists on Nexus Mods against one game: whether each is one of the
* game's mod loaders (by its Nexus page, or a name like "RE-UE4SS"), a Nexus mod of this game, or
* something the app can't check (hosted elsewhere, another game's page), and whether it is installed.
*
*/
import type { ModloaderKind, ModMissingRequirements, NexusRequirement, RequirementStatus } from '@shared/types';
import type { ModsContext } from './context';
import { loadManifest } from './installer';
import type { ModRecord } from './store/manifest';

/** What the game has of each mod loader it lists: installed or not, and the Nexus pages it comes from. */
export interface LoaderFacts {
    kind: ModloaderKind;
    installed: boolean;
    pages: readonly { game: string; modId: number }[];
}

export interface RequirementFacts {
    /** The game's Nexus domain. */
    slug: string;
    records: readonly Pick<ModRecord, 'nexus' | 'enabled'>[];
    loaders: readonly LoaderFacts[];
}

const LOADER_NAMES: [ModloaderKind, RegExp][] = [
    ['ue4ss', /ue4ss/i],
    ['dna', /\bdna(?::ue)?\b/i],
];

function loaderOf(req: NexusRequirement, facts: RequirementFacts): ModloaderKind | null {
    const page = req.nexus;
    const byPage = page ? facts.loaders.find((l) => l.pages.some((p) => p.game === page.game && p.modId === page.modId)) : undefined;
    if (byPage) return byPage.kind;
    return LOADER_NAMES.find(([, pattern]) => pattern.test(req.name))?.[0] ?? null;
}

export function evaluateRequirements(requirements: readonly NexusRequirement[], facts: RequirementFacts): RequirementStatus[] {
    return requirements.map((req) => {
        const loader = loaderOf(req, facts);
        if (loader) {
            // A loader the game's config does not list counts as missing: the mod expects it.
            const installed = facts.loaders.find((l) => l.kind === loader)?.installed ?? false;
            return { ...req, kind: 'loader', loader, installed };
        }
        const page = req.nexus;
        if (page && page.game === facts.slug) {
            const installed = facts.records.some((r) => r.enabled && r.nexus?.modId === page.modId);
            return { ...req, kind: 'mod', loader: null, installed };
        }
        return { ...req, kind: 'other', loader: null, installed: null };
    });
}

/** The game's facts: its Nexus domain, installed mods and mod loaders. Null without a Nexus page. */
async function factsOf(m: ModsContext, gameId: string): Promise<{ facts: RequirementFacts; records: ModRecord[] } | null> {
    const { game, ctx } = await m.resolveGame(gameId);
    const slug = game.nexusSlug;
    if (!slug) return null;
    const records = (await loadManifest(ctx)).mods;
    const statuses = await m.core.modloader.status(game).catch(() => []);
    const loaders: LoaderFacts[] = game.modloaderSpecs.map((spec) => ({
        kind: spec.kind,
        installed: statuses.some((s) => s.kind === spec.kind && s.state === 'installed'),
        pages: spec.sources.flatMap((s) => (s.type === 'nexus' ? [{ game: s.game.toLowerCase(), modId: s.modId }] : [])),
    }));
    return { facts: { slug: slug.toLowerCase(), records, loaders }, records };
}

/** A Nexus mod's requirements, checked against the game. */
export async function requirementsFor(m: ModsContext, gameId: string, modId: number, refresh = false): Promise<RequirementStatus[]> {
    const found = await factsOf(m, gameId);
    if (!found) return [];
    const { facts } = found;
    const listed = (await m.core.nexus.requirements([{ game: facts.slug, modId }], { refresh })).get(`${facts.slug}:${modId}`) ?? [];
    // A mod never requires itself (some pages list their own other files).
    return evaluateRequirements(listed, facts).filter((r) => !(r.kind === 'mod' && r.nexus?.modId === modId));
}

/** Installed (switched-on) Nexus mods of the game whose requirements are not all installed. One request for all of them. */
export async function missingRequirements(m: ModsContext, gameId: string): Promise<ModMissingRequirements[]> {
    const found = await factsOf(m, gameId);
    if (!found) return [];
    const { facts, records } = found;
    const mods = records.filter((r) => r.enabled && r.nexus);
    const modIds = [...new Set(mods.map((r) => r.nexus?.modId ?? 0))];
    if (modIds.length === 0) return [];
    const listed = await m.core.nexus.requirements(modIds.map((modId) => ({ game: facts.slug, modId })));
    const result: ModMissingRequirements[] = [];
    for (const record of mods) {
        const modId = record.nexus?.modId ?? 0;
        const missing = evaluateRequirements(listed.get(`${facts.slug}:${modId}`) ?? [], facts).filter((r) => r.installed === false && !(r.kind === 'mod' && r.nexus?.modId === modId));
        if (missing.length) result.push({ modKey: record.key, name: record.name, modId, missing });
    }
    return result;
}
