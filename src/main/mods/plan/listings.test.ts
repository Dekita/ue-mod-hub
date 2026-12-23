/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/plan/listings.test.ts
* 
* Tests for planning real top Nexus mod uploads with each game's install rules against snapshots.
* 
* Real uploads through the install rules: what is inside the most-downloaded mods of each built-in
* game (fetched by scripts/fetch-mod-listings.mjs) is planned with that game's rules, and the result
* is compared with a readable snapshot per game. A rule change shows up as a snapshot diff.
* 
* Listings carry paths and sizes only, so code facts that need file contents (the logic-mod marker)
* are false here: loose paks that are really Blueprint mods show as ~mods.
* 
*/
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { placementGroups } from '@shared/placement-groups';
import type { ArchiveEntry } from '@shared/types';
import { gameConfigSchema, toInstallRules, toVariants } from '../../games/catalog/schema';
import { mergeRules } from './rule-engine';
import { planInstall } from './planner';
import { layoutFromPaths } from './layout';
import { UE_PROFILE } from './ue-profile';
import { gamePaths } from '../testing/game-paths';

interface Listing {
    game: string;
    nexusSlug: string;
    fetchedAt: string;
    mods: { modId: number; fileId: number; name: string; files: [string, number][] }[];
}

const LISTINGS = join(__dirname, '..', 'testing', 'listings');
const GAMES = join(__dirname, '..', '..', '..', '..', 'resources', 'games');
/** Skip reasons that are expected and not worth a line each. */
const QUIET_REASONS = new Set(['Documentation file', 'System file']);

function entriesOf(files: readonly [string, number][]): ArchiveEntry[] {
    return files.map(([path, sizeBytes]) => ({ path, isDirectory: false, sizeBytes }));
}

function report(listing: Listing): string {
    const raw: unknown = JSON.parse(readFileSync(join(GAMES, listing.game, 'game.json'), 'utf8'));
    const config = gameConfigSchema.parse(raw);
    const variant = toVariants(config, raw).game;
    const target = variant?.platforms.steam ?? Object.values(variant?.platforms ?? {})[0];
    if (!target) throw new Error(`${listing.game}: no game variant`);
    // The game's DNA entry counts even while it is switched off: the listing shows what mods look like.
    const dnaSupported = !!config.variants.game?.modloaders?.dna;
    const layout = layoutFromPaths(gamePaths({ root: join('X:', 'Game'), projectRoot: target.projectRoot, exe: 'Game.exe' }), target.projectRoot, { dnaSupported });
    const rules = mergeRules(UE_PROFILE, toInstallRules(config));

    let clean = 0;
    let partial = 0;
    let empty = 0;
    const sections: string[] = [];
    for (const mod of listing.mods) {
        const plan = planInstall({ entries: entriesOf(mod.files), layout, rules, target: 'auto', modName: mod.name, hints: { logicModMarker: false } });
        const loud = plan.skipped.filter((s) => !QUIET_REASONS.has(s.reason));
        if (plan.files.length === 0) empty++;
        else if (loud.length > 0) partial++;
        else clean++;
        const needs = plan.needs.length > 0 ? ` [needs ${plan.needs.join(', ')}]` : '';
        const lines = [`## ${mod.modId} ${mod.name} (file ${mod.fileId}): ${plan.files.length === 0 ? 'NOTHING INSTALLABLE' : plan.target}${needs}`];
        for (const group of placementGroups(plan.files)) lines.push(`  ${group.count} → ${group.folder || '.'}  (${group.rule})`);
        for (const skipped of loud.slice(0, 15)) lines.push(`  skipped ${skipped.path}: ${skipped.reason}`);
        if (loud.length > 15) lines.push(`  skipped ${loud.length - 15} more`);
        const quiet = plan.skipped.length - loud.length;
        if (quiet > 0) lines.push(`  (${quiet} doc/system file${quiet === 1 ? '' : 's'} skipped)`);
        sections.push(lines.join('\n'));
    }
    const header = [
        `# ${listing.game} (nexusmods.com/${listing.nexusSlug}), ${listing.mods.length} most-downloaded mods, fetched ${listing.fetchedAt}`,
        `# all files placed: ${clean} · some files not placed: ${partial} · nothing installable: ${empty}`,
    ];
    return `${[...header, '', ...sections].join('\n')}\n`;
}

const files = (() => {
    try {
        return readdirSync(LISTINGS).filter((f) => f.endsWith('.json'));
    } catch {
        return [];
    }
})();

describe.skipIf(files.length === 0)('real mod listings', () => {
    for (const file of files) {
        const listing = JSON.parse(readFileSync(join(LISTINGS, file), 'utf8')) as Listing;
        it(`plans the ${listing.game} listing as before`, async () => {
            await expect(report(listing)).toMatchFileSnapshot(join(LISTINGS, '__snapshots__', `${listing.game}.txt`));
        });
    }
});
