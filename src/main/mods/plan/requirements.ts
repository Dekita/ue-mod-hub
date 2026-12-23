/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/plan/requirements.ts
* 
* Turns an install plan's needs into requirements marked installed or missing so the app can warn
* first.
* 
* Turns the needs of an install plan ("ue4ss", "dna", framework ids) into requirements with an
* installed / missing state, so the app can warn before a mod that cannot work is installed.
* 
*/
import type { ModloaderKind, ModRequirement } from '@shared/types';
import { LOADER_DRIVERS } from '../../modloader/drivers';
import { LOADER_LABELS } from '../../modloader/source';
import { lstatOrNull, resolveInside } from '../fsutil';
import type { GameContext } from '../placement';
import { LOADER_NEEDS } from './rule-engine';
import type { InstallPlan } from './planner';
import { joinRel } from '@shared/rel-path';

const isLoader = (id: string): id is ModloaderKind => (LOADER_NEEDS as readonly string[]).includes(id);

async function exists(ctx: GameContext, rel: string): Promise<boolean> {
    try {
        return (await lstatOrNull(resolveInside(ctx.root, rel))) !== null;
    } catch {
        return false;
    }
}

/**
 * True when the plan itself installs the file `rel` (the archive is the framework). Only an exact
 * file counts: mods that use a framework often install into a folder inside it.
 */
function planProvides(plan: InstallPlan, rel: string): boolean {
    const key = rel.toLowerCase();
    return plan.files.some((f) => f.dest.toLowerCase() === key);
}

/** Requirements for the plan's needs, in the plan's order. Never throws for a broken game folder. */
export async function checkRequirements(ctx: GameContext, plan: InstallPlan): Promise<ModRequirement[]> {
    const { game } = ctx;
    const out: ModRequirement[] = [];
    for (const id of plan.needs) {
        if (isLoader(id)) {
            const installed = await LOADER_DRIVERS[id].detect(game).catch(() => false);
            out.push({ id, kind: 'loader', name: LOADER_LABELS[id], installed, nexus: null });
            continue;
        }
        const framework = ctx.rules.frameworks[id];
        if (!framework) continue;
        let installed = false;
        for (const provided of framework.providedBy) {
            const rel = joinRel(ctx.layout.dirs[provided.in], provided.path);
            if (planProvides(plan, rel) || (await exists(ctx, rel))) {
                installed = true;
                break;
            }
        }
        const nexus = framework.nexusModId && game.nexusSlug ? { game: game.nexusSlug, modId: framework.nexusModId } : null;
        out.push({ id, kind: 'framework', name: framework.name, installed, nexus });
    }
    return out;
}

/** "Needs UE4SS, which is not installed" style lines for the install log. */
export function missingRequirementLines(requirements: readonly ModRequirement[]): string[] {
    return requirements
        .filter((r) => !r.installed)
        .map((r) => {
            const where = r.nexus ? ` (nexusmods.com/${r.nexus.game}/mods/${r.nexus.modId})` : '';
            return `This mod needs ${r.name}, which is not installed${where}. It will not work until ${r.name} is installed.`;
        });
}
