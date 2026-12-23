/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/plan.ts
* 
* Groups a collection plan into install, update, switch and related buckets for display.
* 
*/
import type { CollectionPlan, CollectionPlanItem, CollectionPlanLoader } from '@shared/types';

export interface PlanSummary {
    /** Will be downloaded and installed. */
    install: CollectionPlanItem[];
    /** Installed with a different file; will be replaced. */
    update: CollectionPlanItem[];
    /** Installed with the listed file and switched as the collection has it. */
    keep: CollectionPlanItem[];
    /** Installed with the listed file, and applying switches it on / off. */
    switchOn: CollectionPlanItem[];
    switchOff: CollectionPlanItem[];
    /** Installed but not in the collection: switched off, and removed only when `removeUnlisted` (Nexus mods). */
    unlisted: CollectionPlanItem[];
    /** Listed, not installed, and nothing to install them from. */
    missing: CollectionPlanItem[];
    /** Install/update items that cannot be applied, with `blocked` set. */
    blocked: CollectionPlanItem[];
    /** Blocked only until the user downloads them from the mod's page (CollectionPlanItem.manual). */
    manual: CollectionPlanItem[];
    /** The collection's loaders there is something to say about (not the ones installed as it has them). */
    loaders: CollectionPlanLoader[];
    /** Loaders applying installs. */
    loaderInstalls: CollectionPlanLoader[];
    /** Number of things that change on disk if applied with the given options. */
    changes: number;
    /** True when applying is possible without skipping anything. */
    canApplyAll: boolean;
    /** True when blocked items exist but the rest can still be applied. */
    canApplyPartial: boolean;
}

const byName = (a: CollectionPlanItem, b: CollectionPlanItem) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });

/** An unlisted mod "also remove" uninstalls: one from Nexus Mods. A mod without a Nexus page is only ever switched off. */
export const isRemovable = (item: CollectionPlanItem): boolean => item.action === 'unlisted' && item.nexus !== null;

/**
 * Groups a plan for display. Pure.
 *  - `removeUnlisted` decides whether unlisted Nexus mods that are already off count as changes
 *    (main removes them only then; the ones that are on are switched off either way).
 */
export function summarizePlan(plan: Pick<CollectionPlan, 'items' | 'canApply'> & { loaders?: readonly CollectionPlanLoader[] }, removeUnlisted: boolean): PlanSummary {
    const install: CollectionPlanItem[] = [];
    const update: CollectionPlanItem[] = [];
    const keep: CollectionPlanItem[] = [];
    const switchOn: CollectionPlanItem[] = [];
    const switchOff: CollectionPlanItem[] = [];
    const unlisted: CollectionPlanItem[] = [];
    const missing: CollectionPlanItem[] = [];
    const blocked: CollectionPlanItem[] = [];
    const manual: CollectionPlanItem[] = [];
    for (const item of plan.items) {
        if (item.blocked !== null && (item.action === 'install' || item.action === 'update')) (item.manual ? manual : blocked).push(item);
        else if (item.action === 'install') install.push(item);
        else if (item.action === 'update') update.push(item);
        else if (item.action === 'unlisted') unlisted.push(item);
        else if (item.action === 'missing') missing.push(item);
        else if (item.switch === 'on') switchOn.push(item);
        else if (item.switch === 'off') switchOff.push(item);
        else keep.push(item);
    }
    for (const list of [install, update, keep, switchOn, switchOff, unlisted, missing, blocked, manual]) list.sort(byName);
    const loaders = (plan.loaders ?? []).filter((loader) => loader.state !== 'same');
    const loaderInstalls = loaders.filter((loader) => loader.state === 'install');
    const unlistedChanges = unlisted.filter((item) => item.switch !== null || (removeUnlisted && isRemovable(item))).length;
    const changes = loaderInstalls.length + install.length + update.length + switchOn.length + switchOff.length + unlistedChanges;
    return {
        install,
        update,
        keep,
        switchOn,
        switchOff,
        unlisted,
        missing,
        blocked,
        manual,
        loaders,
        loaderInstalls,
        changes,
        canApplyAll: plan.canApply && blocked.length === 0 && manual.length === 0 && changes > 0,
        canApplyPartial: blocked.length + manual.length > 0 && changes > 0,
    };
}
